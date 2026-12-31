/**
 * Project folders for the front-ends (v6.5.0): the API of the web interface and the `/folder` command.
 * The files are the matter of core/workspace/project-folders.ts; this adds the copy of a repository, which
 * takes a while and goes on in the background, and gets the image for the commands ready meanwhile.
 */
import {
  beginProjectFolder, createProjectFolder, deleteProjectFolder, dropProjectFolder, errorMessage, finishProjectFolder, folderNameOfGitUrl, listProjectFolders,
  MercuryError, projectFolder, projectFolderName, type Principal, type ProjectFolderInfo, type ProjectFolderService,
} from '@mercury/core';
import { copyRepository, ensureProjectImage, probeDocker, repositoryUrl, terminalOf, type LanguageServers } from '@mercury/tools';
import { directToolContext } from './backend.js';
import type { Mercury } from './mercury.js';

export class ProjectFolders implements ProjectFolderService {
  /** Copies that run or failed, by user and folder name. */
  private copies = new Map<string, ProjectFolderInfo>();

  constructor(private m: Mercury) {}

  author(userId: string): string {
    return this.m.db.get<{ value: string }>('SELECT value FROM kv WHERE key = ?', `git-author:${userId}`)?.value ?? '';
  }

  setAuthor(userId: string, author: string): void {
    if (author) this.m.db.run('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', `git-author:${userId}`, author);
    else this.m.db.run('DELETE FROM kv WHERE key = ?', `git-author:${userId}`);
  }

  list(principal: Principal): ProjectFolderInfo[] {
    const mine = [...this.copies].filter(([k]) => k.startsWith(`${principal.username}/`)).map(([, v]) => v);
    return [...mine, ...listProjectFolders(this.m.config.dataDir, principal.username)];
  }

  async create(principal: Principal, o: { name?: string; url?: string }): Promise<ProjectFolderInfo> {
    const { dataDir } = this.m.config;
    const user = principal.username;
    if (!o.url?.trim()) {
      const { name } = createProjectFolder(dataDir, user, o.name ?? '');
      this.copies.delete(`${user}/${name!}`);
      this.prepare(principal);
      return this.info(principal, name!);
    }
    const url = await repositoryUrl(o.url, this.m.config.tools.web.allowPrivateNetworks);
    const wanted = projectFolderName(o.name?.trim() || folderNameOfGitUrl(url) || '') ?? '';
    const busy = [...this.copies].some(([k, v]) => k === `${user}/${wanted}` && v.state === 'copying');
    if (busy) throw new MercuryError(`The project folder "${wanted}" is being created already.`, 'folder_exists', 'project-folders', 409);
    const { name, dir } = beginProjectFolder(dataDir, user, wanted);
    const key = `${user}/${name}`;
    const info: ProjectFolderInfo = { name, modified: new Date().toISOString(), entries: 0, remote: url, state: 'copying' };
    this.copies.set(key, info);
    void this.copy(principal, dir, url)
      .then(() => {
        finishProjectFolder(dataDir, user, name);
        this.copies.delete(key);
      })
      .catch((e: unknown) => {
        dropProjectFolder(dataDir, user, name);
        this.copies.set(key, { ...info, state: 'failed', error: errorMessage(e) });
        this.m.logger.warn(`copying a repository into the project folder "${name}" failed: ${errorMessage(e)}`);
      });
    return info;
  }

  remove(principal: Principal, name: string): void {
    const key = `${principal.username}/${name}`;
    if (this.copies.get(key)?.state === 'failed') this.copies.delete(key);
    const folder = projectFolder(this.m.config.dataDir, principal.username, name);
    if (folder) (this.m.services.extra.languageServers as LanguageServers).stop(folder.dir);
    if (folder || !this.copies.has(key)) deleteProjectFolder(this.m.config.dataDir, principal.username, name);
  }

  private info(principal: Principal, name: string): ProjectFolderInfo {
    return this.list(principal).find((f) => f.name === name)!;
  }

  private copy(principal: Principal, dir: string, url: string): Promise<void> {
    return copyRepository(directToolContext(this.m, principal, 'web', { kind: 'project', dir }), url);
  }

  /** The first command in a project folder should not have to wait for its image. */
  private prepare(principal: Principal): void {
    const backend = terminalOf(directToolContext(this.m, principal, 'cli')).name;
    if (backend !== 'auto' && backend !== 'docker') return;
    void probeDocker()
      .then((p) => (p.reachable ? ensureProjectImage(this.m.config, (l) => this.m.logger.info(l)) : undefined))
      .catch((e: unknown) => this.m.logger.warn(errorMessage(e)));
  }
}
