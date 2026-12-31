/** `mercury language-servers`: which ones are here, and install the others. */
import { installServer, kitOf, serverStates, type Mercury } from '@mercury/runtime';
import type { Args } from './args.js';

export async function languageServersCmd(m: Mercury, a: Args): Promise<void> {
  const [, sub = 'list', ...names] = a._;
  const { servers, enabled } = m.config.tools.codeMode.languageServers;
  const states = serverStates(m.config.dataDir, servers);
  if (sub === 'list') {
    if (a.flags.json) {
      console.log(JSON.stringify(states.map(({ server, program }) => ({ id: server.id, name: server.name, installed: !!program, program, install: server.install.how })), null, 2));
      return;
    }
    console.log('Language servers tell the agent where something is defined and used in your code, and which errors a change brings.\n');
    for (const { server, program } of states) console.log(`  ${server.id.padEnd(12)}${server.name.padEnd(24)}${program ? `here: ${program}` : `not here; ${server.install.how}`}`);
    if (!enabled) console.log('\nThey are switched off: mercury config set tools.codeMode.languageServers.enabled true');
    return;
  }
  if (sub !== 'install') throw new Error('usage: mercury language-servers [list | install <language>...]');
  if (!names.length) throw new Error(`Name the languages: mercury language-servers install ${states.map((s) => s.server.id).join(' ')}`);
  const wanted = names.map((n) => {
    const known = states.find((s) => s.server.id === n.toLowerCase() || Object.hasOwn(s.server.files, n.toLowerCase()));
    if (!known) throw new Error(`There is no language server for "${n}". Known: ${states.map((s) => s.server.id).join(', ')}`);
    return known.server;
  });
  for (const server of new Set(wanted)) {
    if (server.install.npm) console.log(`Installing the language server for ${server.name} into ${kitOf(m.config.dataDir)}`);
    console.log(`✔ ${server.name}: ${await installServer(server, m.config.dataDir)}`);
  }
}
