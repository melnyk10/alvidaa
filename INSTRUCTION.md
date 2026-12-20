# Getting the native custom launcher onto your TV

This is the end-to-end path to run the **native-alvidaa** Home — the dark-glass
Vue launcher in `tools/launcher-host/native-alvidaa.js` — as your TV's actual
Home, replacing the stock VIDAA launcher.

Yes, your instinct is correct: **root comes first.** The native launcher edits
the TV's own UI bundle, so you need a root shell on the TV before you can install
it. The no-root option exists too, but it is a web page bounced over the stock
Home, not a native replacement — see "Which launcher" below.

Everything here points at the repo's own model- and firmware-specific guides for
the exact commands, because the paths, hashes, and root chain differ per TV. Do
not copy a command from another model verbatim.

---

## Which launcher are we installing?

`native-alvidaa` is **Lane 3** in this project ([LANES.md](docs/launcher/LANES.md)):
a Vue/DOM component that replaces `route[0].component` for `/Launcher` inside the
stock `hisenseUI` / `operation-ui` bundle. The stock shell keeps running; only the
Home component is swapped.

| Option | Root? | Native? | When to use |
| --- | --- | --- | --- |
| **Lane 1 — external bridge** | No | No (web page over stock Home) | Keep warranty/OTA; just want a nicer Home fast |
| **Lane 3 — native-alvidaa** *(this guide)* | **Yes** | Yes (Vue inside stock shell) | You want this exact launcher; your SoC isn't on Lane 4 yet |
| **Lane 4 — DirectFB C++** | Yes | Yes (standalone C++/GLES3) | The flagship rooted launcher; a different UI, not this one |

If you don't specifically want *this* component, Lane 4 is the maintained flagship
([DIRECTFB-NATIVE-LAUNCHER.md](docs/launcher/DIRECTFB-NATIVE-LAUNCHER.md)). Lane 3
is a compatibility fallback — maintained, but marked "not yet run on hardware" for
`native-alvidaa` specifically ([NATIVE-ALVIDAA.md](tools/launcher-host/NATIVE-ALVIDAA.md)).

---

## Before you start

- **A TV you own, on your LAN**, plus an always-on host (Pi/NAS/PC) to build from
  and talk to it.
- **Match your model *and* firmware string** against [Tested models](README.md#tested-models)
  character by character. Root is model- and firmware-specific — a chain that works
  on one build does nothing on another.
- **Read [SECURITY.md](SECURITY.md) and [docs/DISCLOSURE.md](docs/DISCLOSURE.md).**
  Root disables safety rails on your own hardware. You are trading warranty and
  safe OTA updates for control.
- **Lane 3 only applies to builds with a writable launcher bundle** (`operation-ui`
  / `hisenseUI`). If yours isn't writable, this lane doesn't apply — you'd use
  Lane 4 instead.

---

## The ladder

The full story and the AI-prompt version of these phases is in
[HACK-YOUR-OWN.md](docs/project/HACK-YOUR-OWN.md). Steps 0–1 are the root work;
2–5 are the native-launcher install.

### 0. Fingerprint the TV

Find your `transport_protocol`, firmware version, and SoC, then check they match a
tested model.

- Read-only checks: open `launcher/fingerprint-full.html` on the TV browser.
- Add or confirm your row in [Tested models](README.md#tested-models) /
  [TESTED-MODELS.md](docs/research/TESTED-MODELS.md).

### 1. Root the TV

This is the gate. Freeze OTA **first** — an update that reseals the hole mid-project
is the real game-over. Then run the root chain documented for *your* model under
[docs/models/](docs/models/), cross-referenced with
[EXPLOITS.md](docs/research/EXPLOITS.md).

The reference MTK9602 chain (`50A51HUV` / `09.01O.P0813`) looks like:

```text
cert-gated MQTT ─► browser file bridge ─► ../ escape ─► unauth local API
    ─► rc.local boot hook ─► root at every boot ─► key-only SSH
```

Newer `09.09` / `09.60` / `09.62` builds and Novatek SoCs use different chains —
see [EXPLOITS.md](docs/research/EXPLOITS.md). For a TV with neither SSH nor adb,
the `vidaa-su` daemon gives you a root command lane
([tools/vidaa-su/README.md](tools/vidaa-su/README.md)).

**End state you need:** a root shell on the TV. The repo's wrapper is
`./server/tv` (defaults to `<tv-ip>:8008`, key `server/keys/tv_root_ed25519`).
Confirm root before going further:

```sh
./server/tv id
# expect: uid=0(root) gid=0(root)
```

### 2. Build the native-alvidaa candidate

You supply the pinned **stock** launcher bundle (vendor code, never committed to
git) and its exact sha256. The build glues your edited `native-alvidaa.js` onto it.

```sh
node tools/launcher-host/build-native-alvidaa.cjs \
  <private-stock-app.js> <private-output.js> <expected-sha256>
```

Argument order is **stock, output, hash** — the hash is last and required (a build
that can't name the stock revision can't be rolled back safely). Output must stay
under `firmware/` or `/tmp/`. Details and the candidate layout:
[NATIVE-ALVIDAA.md → Build](tools/launcher-host/NATIVE-ALVIDAA.md#build).

> Note: `tools/launcher-host/preview-native-home.cjs` is only the desktop **preview
> harness** for iterating on the UI in a browser. It does not install anything.

### 3. Preflight on the TV

Confirm the target bundle is writable and pin its hash before you touch it. On the
reference build that's the `operation-ui` launcher path — yours may differ:

```sh
./server/tv 'ls -ld /APPS/channelA/operation-ui/apps/launcher/js'
./server/tv 'md5sum /APPS/channelA/operation-ui/apps/launcher/js/app.js; \
             sha256sum /APPS/channelA/operation-ui/apps/launcher/js/app.js'
```

A hash mismatch means the bundle moved — stop and re-pin, don't build against a
guess. Full preflight: [NATIVE-ALVIDAA.md → Preflight](tools/launcher-host/NATIVE-ALVIDAA.md#0-preflight-bundle-check-and-safety).

### 4. Stage, install, and restart

Stage the candidate privately on the TV, verify its hash there, then run the
installer through the TV's own Node (phoenix). The route swap is applied to the
writable bundle; the stock shell restarts.

- Install mechanics and the `native-home.cjs` install/update invocation:
  [NATIVE-ALVIDAA.md](tools/launcher-host/NATIVE-ALVIDAA.md) and the shared scaffold
  in [NATIVE-LAUNCHER.md → Source and build](tools/launcher-host/NATIVE-LAUNCHER.md#source-and-build).
- Restart the UI to see first paint: `./server/tv 'killall -9 hisenseUI'` (or reboot).

Rule from the project: never edit TV files in place — fetch → patch → push →
verify the hash.

### 5. Verify on the TV

Walk the on-TV checklist (first paint, smart focus, dock navigation, the apps row,
settings surface, idle screen). It's the numbered sequence in
[NATIVE-ALVIDAA.md → On-TV verification checklist](tools/launcher-host/NATIVE-ALVIDAA.md#on-tv-verification-checklist).

Build-only tests (state machines and contracts, not rendering):

```sh
node --test tools/launcher-host/native-alvidaa.test.cjs
```

---

## Rollback

One supported path, run as root on the TV. It restores the pinned stock bundle
byte-for-byte from the backup manifest and restarts the vendor engine:

```sh
./server/tv 'LD_LIBRARY_PATH=/lib:/usr/local/lib:/basic/lib \
  /opt/pkgs/tv.vidaa.app.phoenix/bin/phoenix \
  /var/local/alvidaa/native-home/native-home.cjs restore'
```

Full teardown (delete the tool dirs and reboot, or factory reset) is in
[HACK-YOUR-OWN.md → Teardown](docs/project/HACK-YOUR-OWN.md).

---

## Caveats worth repeating

- **Model/firmware specific.** The `operation-ui` path, the pinned hash, and the
  root chain above are the *reference* build's. Yours will differ — follow your
  model's guide under [docs/models/](docs/models/).
- **`native-alvidaa` is unverified on hardware.** Its own doc marks every on-TV
  behavior a claim pending hardware verification. Expect to debug on first run.
- **Keep the stock bundle private.** It's vendor code — never commit the stock
  input or the built candidate.
- **OTA stays frozen** for as long as you run a rooted launcher; an update can
  reseal the root hole and/or overwrite the bundle.

## Where things live

| Path | What it is |
| --- | --- |
| `tools/launcher-host/native-alvidaa.js` | The launcher component (what we edit) |
| `tools/launcher-host/build-native-alvidaa.cjs` | Builds the candidate from stock + component |
| `tools/launcher-host/preview-native-home.cjs` | Desktop preview harness (dev only) |
| `tools/launcher-host/NATIVE-ALVIDAA.md` | Build, preflight, install, verify, rollback |
| `docs/launcher/LANES.md` | How the lanes compare |
| `docs/project/HACK-YOUR-OWN.md` | The full phase-by-phase story |
| `docs/models/<Model>/<FW>/` | Your model's root chain and evidence |
| `docs/research/EXPLOITS.md` | Documented root classes per SoC/firmware |
| `SECURITY.md`, `docs/DISCLOSURE.md` | Read before touching root |
