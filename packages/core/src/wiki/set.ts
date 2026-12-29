/**
 * One wiki for everybody, or one per user (`wiki.scope`).
 *
 * With `shared` all users of an installation read and write the same pages. With `user` each user has a
 * wiki of their own under `users/<user id>` of the wiki directory, and nobody else's pages are ever read
 * for them. Changing the setting moves nothing: the shared pages stay where they are.
 */
import { join } from 'node:path';
import { WikiError } from './errors.js';
import { WikiService, type WikiServiceOptions } from './service.js';

export type WikiScope = 'shared' | 'user';

export class WikiSet {
  /** The wiki in the wiki directory itself. */
  readonly shared: WikiService;
  private readonly own = new Map<string, WikiService>();

  constructor(private readonly options: WikiServiceOptions, readonly scope: WikiScope = 'shared') {
    this.shared = new WikiService(options);
  }

  /** The wiki this user works with. */
  forUser(userId: string): WikiService {
    if (this.scope === 'shared') return this.shared;
    // The id becomes a directory name: letters, digits, "_" and "-" only, so it cannot lead elsewhere.
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(userId)) throw new WikiError('this user cannot have a wiki of their own: the user id is not a valid directory name');
    let wiki = this.own.get(userId);
    if (!wiki) this.own.set(userId, (wiki = new WikiService({ ...this.options, dir: join(this.options.dir, 'users', userId) })));
    return wiki;
  }
}
