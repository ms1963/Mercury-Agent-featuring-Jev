#!/usr/bin/env python3
"""Gateway live-test client: plays the human side of each chat protocol against a running Mercury.

  livetest.py matrix-setup                       register @mercury and @alice on the local Conduit
  livetest.py webhook "<text>"  [--user alice]   HMAC-signed POST /webhooks/hook (needs GW_HOOK_SECRET)
  livetest.py email   "<body>"  [--subject s]    SMTP in, wait for the threaded reply over IMAP
  livetest.py irc     "<text>"  [--target t]     DM the bot's nick, or a channel (mention it there)
  livetest.py matrix  "<text>"                   DM room alice -> bot (the bot is invited, auto-joins)

Secrets come from the environment or mx-state.json (0600); nothing is hard-coded.
Standard library only.
"""
import argparse, email, email.utils, hashlib, hmac, imaplib, json, os, smtplib, socket, sys, time, urllib.error, urllib.request
from email.message import EmailMessage

MERCURY = os.environ.get('GW_MERCURY_URL', 'http://127.0.0.1:3100')
HS = os.environ.get('GW_MATRIX_URL', 'http://127.0.0.1:6167') + '/_matrix/client/v3'
STATE, ROOM = 'mx-state.json', 'mx-room.json'


def env(name):
    v = os.environ.get(name)
    if not v:
        sys.exit(f'set {name}')
    return v


def mx(method, path, body=None, token=None):
    headers = {'content-type': 'application/json'}
    if token:
        headers['authorization'] = 'Bearer ' + token
    data = json.dumps(body).encode() if body is not None else None
    try:
        return json.load(urllib.request.urlopen(urllib.request.Request(HS + path, method=method, data=data, headers=headers), timeout=40))
    except urllib.error.HTTPError as e:
        return json.loads(e.read() or b'{}') | {'_status': e.code}


def matrix_setup(_):
    st = {}
    for user in ('mercury', 'alice'):
        pw = os.environ.get(f'GW_MX_{user.upper()}_PASS') or os.urandom(12).hex()
        r = mx('POST', '/register', {'username': user, 'password': pw, 'auth': {'type': 'm.login.dummy'}})
        if 'access_token' not in r:
            r = mx('POST', '/register', {'username': user, 'password': pw, 'auth': {'type': 'm.login.dummy', 'session': r.get('session')}})
        if 'access_token' not in r:
            sys.exit(f'could not register {user}: {r.get("errcode")} (already registered? delete the Conduit data dir)')
        st[user] = {'user_id': r['user_id'], 'token': r['access_token']}
    fd = os.open(STATE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w') as f:
        json.dump(st, f)
    print('registered', {k: v['user_id'] for k, v in st.items()}, '-> tokens in', STATE)


def matrix(a):
    st = json.load(open(STATE))
    alice, bot = st['alice']['token'], st['mercury']['user_id']
    try:
        room = json.load(open(ROOM))['room']
    except FileNotFoundError:
        room = mx('POST', '/createRoom', {'name': 'mercury-test', 'invite': [bot], 'preset': 'private_chat'}, alice)['room_id']
        json.dump({'room': room}, open(ROOM, 'w'))
        print('created room', room, '(bot invited)')
    since = mx('GET', '/sync?timeout=0', None, alice)['next_batch']
    mx('PUT', f'/rooms/{room}/send/m.room.message/t{int(time.time() * 1000)}', {'msgtype': 'm.text', 'body': a.text}, alice)
    t0, got = time.time(), []
    while time.time() - t0 < a.wait and not got:
        d = mx('GET', f'/sync?timeout=10000&since={since}', None, alice)
        since = d['next_batch']
        for ev in d.get('rooms', {}).get('join', {}).get(room, {}).get('timeline', {}).get('events', []):
            if ev['sender'] == bot and ev['type'] == 'm.room.message':
                got.append(ev['content']['body'])
            if ev['type'] == 'm.room.member' and ev.get('state_key') == bot:
                print('bot membership:', ev['content'].get('membership'))
    for g in got:
        print('BOT>', g[:800])
    print(f'[{len(got)} message(s), {time.time() - t0:.1f}s]')


def irc(a):
    s = socket.create_connection(('127.0.0.1', 6667))
    s.settimeout(2)
    w = lambda line: s.sendall((line + '\r\n').encode())
    w('NICK alice'); w('USER alice 0 * :Alice')
    buf, sent, replies, t0, t_sent, last = '', False, [], time.time(), 0.0, 0.0
    while time.time() - t0 < a.wait:
        try:
            buf += s.recv(4096).decode('utf8', 'replace')
        except socket.timeout:
            pass
        while '\r\n' in buf:
            line, buf = buf.split('\r\n', 1)
            if line.startswith('PING'):
                w('PONG ' + line.split(' ', 1)[1])
            if ' 001 ' in line and not sent:
                w('JOIN #mercury-test'); time.sleep(1); w(f'PRIVMSG {a.target} :{a.text}')
                sent, t_sent = True, time.time()
            if line.startswith(':' + a.bot + '!') and 'PRIVMSG' in line:
                replies.append(line.split(' :', 1)[1]); last = time.time()
        if replies and time.time() - last > 4:
            break
    for r in replies:
        print('BOT>', r)
    print(f'[{len(replies)} line(s), {time.time() - t_sent:.1f}s after send]' if sent else '[never registered]')
    w('QUIT'); s.close()


def mail(a):
    pw = env('GW_MAIL_USER_PASS')
    m = EmailMessage()
    m['From'], m['To'], m['Subject'] = 'alice@local.test', 'mercury@local.test', a.subject
    m['Message-ID'] = email.utils.make_msgid(domain='local.test')
    m.set_content(a.text)
    s = smtplib.SMTP('127.0.0.1', 3025); s.login('alice', pw); s.send_message(m); s.quit()
    t0, found = time.time(), []
    while time.time() - t0 < a.wait and not found:
        time.sleep(3)
        i = imaplib.IMAP4('127.0.0.1', 3143); i.login('alice', pw); i.select('INBOX')
        for n in i.search(None, 'UNSEEN')[1][0].split():
            msg = email.message_from_bytes(i.fetch(n, '(RFC822)')[1][0][1])
            part = msg.get_payload(0) if msg.is_multipart() else msg
            found.append((msg['Subject'], bool(msg['In-Reply-To']), (part.get_payload(decode=True) or b'').decode('utf8', 'replace')[:600]))
        i.logout()
    for subj, threaded, body in found:
        print('SUBJECT:', subj, '| In-Reply-To set:', threaded)
        print('BODY>', body)
    print(f'[{len(found)} reply(ies), {time.time() - t0:.1f}s]')


def webhook(a):
    body = json.dumps({'user': a.user, 'text': a.text}).encode()
    sig = 'sha256=' + hmac.new(env('GW_HOOK_SECRET').encode(), body, hashlib.sha256).hexdigest()
    req = urllib.request.Request(f'{MERCURY}/webhooks/{a.name}', data=body, method='POST', headers={'content-type': 'application/json', 'x-mercury-signature': sig})
    t0 = time.time()
    try:
        r = urllib.request.urlopen(req, timeout=200)
        print(r.status, r.read().decode()[:1500])
    except urllib.error.HTTPError as e:
        print(e.code, e.read().decode()[:500])
    print(f'[{time.time() - t0:.1f}s]')


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest='cmd', required=True)
    sub.add_parser('matrix-setup').set_defaults(fn=matrix_setup)
    for name, fn in (('webhook', webhook), ('email', mail), ('irc', irc), ('matrix', matrix)):
        sp = sub.add_parser(name)
        sp.add_argument('text')
        sp.add_argument('--wait', type=int, default=90)
        sp.set_defaults(fn=fn)
        if name == 'webhook':
            sp.add_argument('--user', default='alice'); sp.add_argument('--name', default='hook')
        if name == 'email':
            sp.add_argument('--subject', default='Mercury test')
        if name == 'irc':
            sp.add_argument('--target', default='mercurybo'); sp.add_argument('--bot', default='mercurybo')
    args = p.parse_args()
    args.fn(args)
