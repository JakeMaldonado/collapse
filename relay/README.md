# Collapse encrypted device sync

The desktop uses the **v2 vault** in [vault.ts](src/vault.ts) when the user enables Device Sync. One self-hosted Worker serves one private group of at most five Macs. Each trusted Mac can read and change the entire group snapshot. Collapse users need no account. Operating the Worker requires a Cloudflare account.

The Worker in [vaultWorker.ts](src/vaultWorker.ts) stores a signed, encrypted snapshot. It has no access to desktop files. The app syncs plans, notes, people, supplies, map pins and routes. Conversations, downloaded library files, maps, models and machine settings stay on the Mac. Text copied into a synced record goes with it. Shared-folder plan sync remains a separate feature with readable files.

## Public pilot

[publicWorker.ts](src/publicWorker.ts) and [wrangler.public.toml](wrangler.public.toml) are a separate deployment. Anyone can start an isolated group. No private setup token is accepted. Authorization for existing groups still uses signed membership. Sharing the endpoint never grants access to a group. A group member can copy or change anything in that group.

- One SQLite Durable Object partitions data by group. The pilot accepts up to 100 active groups and 12 successful registrations per minute globally. It shares capacity across users, so a busy or abusive group can affect others. Edge limits are 60 requests per 10 seconds per source IP, 4 registration attempts per minute per source IP and 24 valid work stamps per minute per location. These limits cannot guarantee availability or bound metered costs. Monitor account usage and set alerts separately.
- The first write has a group-specific SHA-256 work stamp. Requests need synchronized clocks. No stamp is necessary for routine sync. The Worker validates length, complexity, signed ownership, membership and sequence. It limits simultaneous buffered requests. A full pilot returns 507. A temporary limit returns 429.
- Successful reads and new writes extend retention. After 90 inactive days the Worker expires the group on an alarm or access. It removes snapshots, membership, links and nonce rows, retaining a one-way digest of the group identifier to prevent replay. Expiry ends recovery through that group. The provider handles IP addresses, timing and request sizes. The relay sees group IDs, public keys, membership, sequence numbers and ciphertext. Provider backups and infrastructure logs may have separate retention policies.
- The app ships without credentials. A source build can select **Public pilot** and enter a verified HTTPS origin. To prefill it, set `COLLAPSE_PUBLIC_RELAY` to the public HTTPS origin when running `npm run build` or `npm run dist -- --publish never`. The address is visible in the binary. Do not embed secrets or include private URLs. Sync stays off until explicit enrollment.
- Run `wrangler deploy --dry-run --config wrangler.public.toml` from this directory to inspect the separate bundle. Verify the account, name, SQLite migration and distinct rate limit namespaces before authorizing a public deployment. The public binding is PILOT and the rate bindings are TRAFFIC, REGISTRATION and REGION. The public Worker serves `GET /health` without any group data. Do not deploy the test fixture. Run the private checklist below only for a single-group Worker.

## Verify locally

Install the desktop dependencies first, following the [setup guide](../docs/SETUP.md). While connected, install the relay development dependencies from this directory. Use Node 22.23.4 or a compatible release.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run typecheck
npm test
```

The tests use temporary SQLite-backed Durable Objects in Miniflare, with loopback access and no external Worker requests. They use synthetic data and new keys. No deployment, account or real device registration is needed. The vault tests exercise setup authorization, pairing, signed catch-up across 64 writes, gaps beyond that window, invalid proofs, revocation, replay, rollback, tampering, concurrent writes during recovery, interrupted acknowledgements and conditional reads.

To check the bundle with a trusted local Wrangler installation, run the following from this directory. This creates a local build only. The checked version was Wrangler 4.173.1.

```sh
WRANGLER_SEND_METRICS=false wrangler deploy --dry-run
```

## Operator checklist for a future deployment

Deployment is a separate decision. Keep the local test endpoint and disposable keys separate from any live group.

1. Review the protocol, costs, [Cloudflare limits](https://developers.cloudflare.com/durable-objects/platform/limits/) and account access. A public URL can attract unwanted requests even when the Worker refuses them. Apply rate limits, check quotas, restrict administrative access and avoid logging request bodies, authorization headers or full group URLs.
2. Give the Worker a unique name in [wrangler.toml](wrangler.toml) and check the target account. Use the configured SQLite migration, VAULT and VAULT_LIMIT bindings. Choose a distinct rate-limit namespace ID if another Worker already uses this one. Reserve one Worker per group. Do not reuse an existing production name.
3. Only after authorization, deploy that configuration using Wrangler in this directory. An empty vault rejects creation until a [Worker secret](https://developers.cloudflare.com/workers/configuration/secrets/) named `VAULT_SETUP` is present. Use a cryptographic password generator to produce exactly 32 random bytes encoded as unpadded base64url (43 characters). Store the value securely. One way to generate it in a private terminal is `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`. Avoid shared terminals and session recording.
4. Set the secret through the Cloudflare dashboard or the interactive prompt of `wrangler secret put VAULT_SETUP` in the same Worker configuration. Never pass it as an argument or put it in the source tree. Confirm a direct HTTPS origin with no redirects, URL credentials, path or query. Test with synthetic data on a separate Worker before using personal records.
5. On the first Mac, open **Device Sync → Start here**. Enter the verified origin and setup token. Review the sync scope and store the separate recovery code offline before confirming group creation. After confirming creation, remove the setup secret from the Worker. Existing membership continues to work. Retiring the token also prevents reuse after an accidental storage reset.

## Pair, revoke and recover

- **Pair.** On the owner Mac, choose **Invite a Mac**. Hand the invitation directly to the joining Mac over a trusted channel. On that Mac, verify the relay address in person, choose **Join**, paste the invitation and generate the proof. Return the proof directly to the owner. Type the fingerprint shown by the joining Mac into the owner Mac. Once approved, compare the complete approved fingerprint on both screens in person before confirming on the joining Mac. An attacker controlling both transfers can substitute their own group. Never pair from an unsolicited invitation.
- **Retry.** The invitation names the current signed head and expires after five minutes. An accepted write, including admission, invalidates that invitation. If it expires or the group changes, generate another. Keep device clocks synchronized. A successful write confirms relay acceptance only. Another device must connect to receive it.
- **Revoke.** The owner removes a member and replaces the snapshot with a fresh encryption key for the remaining members and recovery identity. Check that the operation succeeds. If a member updates data concurrently, the client can retry revocation or recovery up to twice, only after a stale-write response and signed proof of data progress under unchanged membership. Network timeouts and unknown outcomes require checking the current group. An offline request cannot revoke access until the relay accepts it. Earlier downloads and saved copies remain available to that device.
- **Recover.** On a trusted replacement Mac, enter the verified origin and recovery code under **Recover**. This replaces the owner and removes every existing device. Invite trusted Macs again. Take separate backups of pending local edits. Losing the code and the owner can make administration impossible. Anyone holding the recovery code can read captured snapshots and take over the vault. Recovery retains that same code. The group identifier derives from the recovery public identity. If the code leaks, pause sync, preserve trusted local copies, retire the old endpoint and create a fresh group on a new Worker. Confirm the new recovery code, then pair each trusted Mac again. Earlier ciphertext remains at risk. Replacing the owner on the old Worker cannot rotate a compromised root.

## Request handling

Use the same app and Worker protocol version. The desktop adapter sets the headers from [vaultHeaders.ts](src/vaultHeaders.ts). Preserve these headers and the body length across proxies. Never log them.

- Every POST targets a single group digest path. The Worker requires `X-Vault-Kind` and `X-Vault-Sender`. Reads have an 8 KiB limit. Writes include `X-Vault-Meta`, `X-Vault-Payload` (a hash) and `X-Vault-Proof` (the signature). Resets also carry the replacement public owner key and root proof in `X-Vault-Owner` and `X-Vault-Root`. The initial creation request requires the setup token in the authorization header.
- The Worker rejects requests when the rate limit binding is missing or unavailable. Its [rate limit](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) allows up to 60 requests per 10 seconds for each source IP and operation kind. Cloudflare applies this approximately per location. Distributed traffic can still affect availability and cost. A shared address can hit the limit.
- The object checks the group, operation and sender before reading a body. It verifies the setup token or signed write headers before buffering large writes. It checks the complete signed body and rechecks the checkpoint inside the storage transaction before accepting a change.

## Security boundaries

- The owner certificate carries a recovery signature. The owner signs the device list. Each snapshot is signed by an active member using ML-DSA-65. The client uses a fresh random snapshot key, XChaCha20-Poly1305 and an individual key wrap per recipient, including recovery, using [X-Wing](https://github.com/paulmillr/noble-post-quantum#hybrid-x-wing-kitchensink-and-others) (ML-KEM-768 with X25519) and HKDF-SHA256. Private device and recovery seeds stay outside the Worker.
- The Worker verifies membership, signature, recipients and predecessor. It replaces ciphertext and checkpoint in one [SQLite transaction](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/). Reads require short-lived, signed requests and single-use nonces. The desktop limits the uncompressed snapshot to 16 MiB and the compressed base64url text to 3 MiB. The protocol accepts up to 6 MiB per wire message. Adding a sixth member or sending an oversized change cannot evict an old snapshot. Keep the local copy and reduce data or review capacity.
- Current state replaces the previous snapshot. The Worker also retains up to 64 signed headers containing metadata, ciphertext digests and signatures. A membership change clears earlier headers. Cloudflare storage backups or point-in-time recovery may retain prior ciphertext. The service sees public keys, group and device identifiers, IP addresses, timing, sizes and membership changes. Membership authorizes writes. A compromised member can replace or corrupt shared data.
- Clients prioritize the recovery-signed authority epoch, then the owner-signed membership revision, then the data sequence. A compromised member cannot override a newer revocation by inflating the data sequence. Within a fixed roster the client rejects data rollback, same-sequence forks and wrong adjacent predecessors. When a device misses up to 64 writes under unchanged membership, it verifies each intervening signed header back to its own checkpoint. The sequence numbers, group, roster, parent digests, author signatures and final link all have to match for automatic catch-up. Missing, invalid or incomplete proofs and roster changes flag the snapshot for review. Review disputed edits on trusted Macs before accepting them. For persistent checkpoint mismatches, pause sync, preserve both copies and compare checkpoints on the devices. Restore or re-pair only after confirming a trusted copy. The relay can still suppress writes, lie about delivery, partition peers or serve stale state during recovery without an independent checkpoint. A chain proves continuity with the local checkpoint. It cannot reveal a hidden revocation or prevent a colluding member and relay from maintaining competing branches. Compare the full checkpoint on trusted Macs if they disagree. Keep independent backups. This design requires specialist review before sensitive production use.

## Local recovery and limits

The app binds the pairing to the selected profile. It encrypts sync state with AES-256-GCM and wraps a random key using Electron [safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage). On macOS this uses Keychain. Different local build signatures may cause another access prompt. Ordinary app files retain their original local formats. Use disk encryption and backups. The encrypted device state and one previous generation live in the application support directory under `device-sync/`. A previous generation is never trusted automatically. Archive damaged state in the app before re-pairing.

The app keeps pre-change records from remote replacements and deletions in a bounded, encrypted local history. It keeps the latest batch and retains older entries up to 256 entries or 32 MiB. Disconnecting removes active sync history. Archived files can still contain old encrypted secrets. An outside editor can race a write. Each file is replaced separately. If an apply is interrupted, keep the original files and let the next sync reconcile before making further changes.

## Legacy lab demo

`npm run demo -- --qr` runs the separate plan-only v1 experiment with simulated QR pairing. Its 32-event log, 48,000-byte plan limit and in-memory sessions apply only to that demo. The desktop uses v2. The v1 Worker cannot serve a v2 vault and there is no automatic migration. Do not deploy the v1 sample.
