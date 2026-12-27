import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { read, reserve, settle } from './ledger.ts';
import { cost, DISK_GIB, MACHINES } from './prices.ts';

const run = promisify(execFile);
const LABEL = 'experiment=upwind-remote';
/** The network is this experiment's own, so nothing here can touch the rules of another. */
const NETWORK = 'upwind-remote-experiment';
const EGRESS_GIB = 5;

export interface Machine {
  name: string;
  project: string;
  zone: string;
  machine: string;
  /** For `ssh -F`. `direct` goes to the machine's address, `iap` through Google's proxy. */
  sshConfig: string;
}

export class Cloud {
  readonly project: string;
  readonly region: string;
  readonly work = mkdtempSync(join(tmpdir(), 'upwind-remote-gcp-'));

  constructor(project: string, region: string) {
    this.project = project;
    this.region = region;
  }

  async gcloud<T = unknown>(...args: string[]): Promise<T> {
    const { stdout } = await run(
      'gcloud',
      [...args, `--project=${this.project}`, '--format=json', '--quiet'],
      { maxBuffer: 1 << 26 },
    );
    return (stdout.trim() === '' ? undefined : JSON.parse(stdout)) as T;
  }

  /** The caller's own address, which is all the firewall lets in. */
  async #myAddress(): Promise<string> {
    const answer = await fetch('https://checkip.amazonaws.com');
    const address = (await answer.text()).trim();
    if (!/^\d+\.\d+\.\d+\.\d+$/.test(address))
      throw new Error(`could not tell this machine's IPv4 address: ${address}`);
    return address;
  }

  async #ensureNetwork() {
    const networks = await this.gcloud<unknown[]>(
      'compute',
      'networks',
      'list',
      `--filter=name=${NETWORK}`,
    );
    if (networks.length === 0)
      await this.gcloud('compute', 'networks', 'create', NETWORK, '--subnet-mode=custom');
    const subnets = await this.gcloud<unknown[]>(
      'compute',
      'networks',
      'subnets',
      'list',
      `--filter=name=${NETWORK} AND region:${this.region}`,
    );
    if (subnets.length === 0) {
      await this.gcloud(
        'compute',
        'networks',
        'subnets',
        'create',
        NETWORK,
        `--network=${NETWORK}`,
        `--region=${this.region}`,
        '--range=10.78.0.0/24',
      );
    }
    // SSH and ping, from this address and from Identity-Aware Proxy. No port of a dev server is open:
    // it listens on the machine's loopback, and is reached through SSH.
    const mine = `${await this.#myAddress()}/32`;
    const rules = await this.gcloud<{ name: string }[]>(
      'compute',
      'firewall-rules',
      'list',
      `--filter=name~^${NETWORK}`,
    );
    const verb =
      rules.length === 0
        ? ['create', NETWORK, `--network=${NETWORK}`, '--direction=INGRESS', '--allow=tcp:22,icmp']
        : ['update', NETWORK];
    await this.gcloud(
      'compute',
      'firewall-rules',
      ...verb,
      `--source-ranges=${mine},35.235.240.0/20`,
    );
  }

  /** A zone of the region that has this kind of machine. */
  async #zone(machine: string): Promise<string> {
    const found = await this.gcloud<{ zone: string }[]>(
      'compute',
      'machine-types',
      'list',
      `--filter=name=${machine} AND zone~^${this.region}`,
    );
    const zone = found.map((type) => type.zone.split('/').at(-1)!).sort()[0];
    if (!zone) throw new Error(`${this.region} has no ${machine}`);
    return zone;
  }

  async create(machine: string, minutes: number): Promise<Machine> {
    const zone = await this.#zone(machine);
    const name = `upwind-remote-${Date.now().toString(36)}`;
    const key = join(this.work, name);
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'upwind-remote', '-f', key]);
    const metadata = join(this.work, `${name}.keys`);
    writeFileSync(metadata, `dev:${readFileSync(`${key}.pub`, 'utf8').trim()}\n`);
    await this.#ensureNetwork();

    reserve({
      name,
      project: this.project,
      machine,
      zone,
      createdAt: new Date().toISOString(),
      reserved: cost(machine, minutes / 60, EGRESS_GIB),
    });
    // Three things end this machine, and each works without the others: the caller's `finally`, the
    // limit below that Compute Engine itself enforces by deleting it, and `experiment.ts down`.
    const [created] = await this.gcloud<any[]>(
      'compute',
      'instances',
      'create',
      name,
      `--zone=${zone}`,
      `--machine-type=${machine}`,
      `--max-run-duration=${minutes}m`,
      '--instance-termination-action=DELETE',
      '--no-restart-on-failure',
      `--labels=${LABEL}`,
      `--network=${NETWORK}`,
      `--subnet=${NETWORK}`,
      '--image-family=debian-12',
      '--image-project=debian-cloud',
      `--boot-disk-size=${DISK_GIB}GB`,
      `--boot-disk-type=${MACHINES[machine]!.disk}`,
      '--boot-disk-auto-delete',
      '--no-service-account',
      '--no-scopes',
      '--metadata=block-project-ssh-keys=true,enable-oslogin=FALSE,serial-port-enable=FALSE',
      `--metadata-from-file=ssh-keys=${metadata},startup-script=${join(import.meta.dirname, 'startup.sh')}`,
    );
    const address: string = created.networkInterfaces[0].accessConfigs[0].natIP;
    const sshConfig = join(this.work, `${name}.ssh`);
    const shared = `  User dev
  IdentityFile ${key}
  IdentitiesOnly yes
  UserKnownHostsFile ${key}.hosts
  StrictHostKeyChecking accept-new
  HostKeyAlias ${name}
  LogLevel ERROR
`;
    writeFileSync(
      sshConfig,
      `Host direct
  HostName ${address}
${shared}
Host iap
  HostName ${name}
  ProxyCommand gcloud compute start-iap-tunnel ${name} 22 --listen-on-stdin --zone=${zone} --project=${this.project} --verbosity=error
${shared}`,
    );
    return { name, project: this.project, zone, machine, sshConfig };
  }

  /** Waits for the startup script to have installed Node.js and pnpm. */
  async ready({ sshConfig }: Machine) {
    for (let i = 0; i < 90; i += 1) {
      try {
        await run('ssh', [
          '-F',
          sshConfig,
          '-o',
          'BatchMode=yes',
          '-o',
          'ConnectTimeout=5',
          'direct',
          'test -f /var/lib/upwind-remote-ready',
        ]);
        return;
      } catch {
        await new Promise((r) => setTimeout(r, 4000));
      }
    }
    throw new Error('the machine did not become ready in 6 minutes');
  }

  async #delete(name: string, zone: string) {
    await this.gcloud('compute', 'instances', 'delete', name, `--zone=${zone}`);
    this.#settle(name);
  }

  #settle(name: string) {
    const entry = read().find((candidate) => candidate.name === name);
    if (!entry || entry.settled !== undefined) return;
    const hours = (Date.now() - Date.parse(entry.createdAt)) / 3_600_000;
    settle(name, cost(entry.machine, hours, EGRESS_GIB));
  }

  /** Machines and disks with this experiment's label, whoever made them. */
  async remaining() {
    const [instances, disks] = await Promise.all([
      this.gcloud<{ name: string; zone: string; status: string }[]>(
        'compute',
        'instances',
        'list',
        `--filter=labels.${LABEL}`,
      ),
      this.gcloud<{ name: string; zone?: string }[]>(
        'compute',
        'disks',
        'list',
        '--filter=name~^upwind-remote-',
      ),
    ]);
    return { instances, disks };
  }

  /** Deletes everything the experiment has in the project. Safe to run at any time, and more than once. */
  async down() {
    const { instances } = await this.remaining();
    await Promise.all(
      instances.map(({ name, zone }) => this.#delete(name, zone.split('/').at(-1)!)),
    );
    const { disks, instances: left } = await this.remaining();
    for (const { name, zone } of disks)
      await this.gcloud('compute', 'disks', 'delete', name, `--zone=${zone!.split('/').at(-1)}`);
    // A machine that reached its limit was deleted by Compute Engine. What it cost is at most this.
    for (const { name, project, settled } of read()) {
      if (
        project === this.project &&
        settled === undefined &&
        !left.some((instance) => instance.name === name)
      )
        this.#settle(name);
    }
    const attempt = (...args: string[]) =>
      this.gcloud(...args).catch((error: Error) => {
        if (!/was not found/.test(error.message)) throw error;
      });
    await attempt('compute', 'firewall-rules', 'delete', NETWORK);
    await attempt('compute', 'networks', 'subnets', 'delete', NETWORK, `--region=${this.region}`);
    await attempt('compute', 'networks', 'delete', NETWORK);
  }
}

export const hasGcloud = () =>
  (process.env.PATH ?? '').split(':').some((directory) => existsSync(join(directory, 'gcloud')));
