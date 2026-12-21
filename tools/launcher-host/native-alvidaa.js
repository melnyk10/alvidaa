/* alvidaa native Home: premium minimal dark-glass launcher as a Vue component.
 *
 * This is the alvidaa variant in lane 3, not a second product. It reuses the
 * shared scaffold: native-entry.js does the route swap, native-platform.js
 * supplies apps and inputs through the vendor SDK, and native-home.cjs
 * installs and restores. Only the design lives here.
 *
 * Design:
 *   - quiet top-right clock & date; calm studio negative space
 *   - focused input hero title + connected/standby status + OK action cue
 *   - sculptural inputs dock at the bottom edge (5 cards per page, 320x248)
 *     carrying Cobalt-safe build-time raster PNG hardware renders per connected
 *     device class (with scaled div-shape fallback when no PNGs are baked)
 *   - view 2 pans smoothly to pinned favorites + studio-icon Apps, TV Settings
 *     and Home Settings doors (horizontally paged so nothing clips off-screen)
 *   - 7-column grouped Apps overlay + dark-glass Home Settings surface
 *   - burn-in-safe drifting Idle clock layer
 *
 * No canvas, no iframe, no SVG rendering, no global CSS, no XHR. Every icon
 * and hardware render paints via background-image PNG data URIs or allowlisted
 * local/vendor paths (findings 13 section 8).
 */
(function (root) {
  "use strict";
  // Apps, inputs and settings rows slide clean-home style instead of paging:
  // eight 170px tiles fill the 1696px between the 112px margins
  // (8*170 + 7*48 = 1696).
  var ROW_TILE = 170, ROW_GAP = 48, ROW_PITCH = ROW_TILE + ROW_GAP, ROW_VISIBLE = 8;
  var ROW = { tile: ROW_TILE, gap: ROW_GAP, visible: ROW_VISIBLE, radius: 36 };
  // Holding OK this long on an app or input opens the Move / Hide menu.
  var HOLD_MS = 650;
  // The overlay sits on an 8px grid (1792-wide panel, 7 columns, 56px padding
  // and 56px gutters -> 192x144 dark-glass app tiles inside 168px slots).
  var OVERLAY_COLS = 7, OVERLAY_CELL = 168, OVERLAY_PAD = 56, OVERLAY_GUTTER = 56;
  var ICON = 82;
  // Gentle periodic source refresh while idle-awake on Home so delayed HDMI-CEC
  // OSD names (e.g. HDMI1 -> "PlayStation 5") update titles & device art live.
  var REFRESH_INTERVAL_SEC = 10;
  // The name editor's on-screen keyboard: A-Z then 0-9 as a six-column grid,
  // with the four action cells in the last row. Up/Down moves KB_COLS cells.
  var KB_COLS = 6;
  var KB_CELLS = (function () {
    var cells = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".split("");
    cells.push("SPACE", "BACKSPACE", "CLEAR", "DONE");
    return cells;
  })();
  // What the action cells say on screen; KB_CELLS keeps the ids kbPress uses.
  var KB_LABELS = { SPACE: "\u041f\u0420\u041e\u0411\u0406\u041b", BACKSPACE: "\u0421\u0422\u0415\u0420\u0422\u0418", CLEAR: "\u041e\u0427\u0418\u0421\u0422\u0418\u0422\u0418", DONE: "\u0413\u041e\u0422\u041e\u0412\u041e" };
  var NAME_MAX = 24;
  var GROUP_MAX = 32;
  var GROUP_NAME_MAX = 80;
  var GROUP_MEMBERS_MAX = 128;
  function utf8Bytes(str) {
    var s = String(str || ""), n = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
        var next = s.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) { n += 4; i++; }
        else n += 3;
      } else n += 3;
    }
    return n;
  }
  // Recently-used ordering (issue #55): alvidaa_recent maps app id -> last
  // launch epoch ms and is pruned to this many entries.
  var RECENT_MAX = 40;
  // Idle screen (issue #58): minutes of no key and no source change before
  // the Home fades to the clock-only layer. 0 is off, which is the default.
  var IDLE_STEPS = [0, 1, 5, 15];
  // Brand colours, so a letter badge reads as the app rather than as a random
  // hue. Only used when the build gives us no icon.
  var BRANDS = [
    [/netflix/i, "#b20710"],
    [/youtube/i, "#c4302b"],
    [/prime|amazon/i, "#17689c"],
    [/disney/i, "#113ccf"],
    [/spotify/i, "#1db954"],
    [/plex/i, "#e5a00d"],
    [/apple\s*tv/i, "#1d1d1f"],
    [/hulu/i, "#1ce783"],
    [/hbo|max\b/i, "#5b2c8d"],
    [/paramount/i, "#0064ff"],
    [/peacock/i, "#111111"],
    [/browser/i, "#3b82f6"],
    [/live\s*tv|tv\s*channels/i, "#0ea5e9"],
    [/settings/i, "#64748b"]
  ];

  // Cobalt can ignore the `autoplay` attribute on <video> — the browser
  // preview only plays because it calls play() explicitly. Nudge playback
  // once the element is inserted, and retry when data is ready.
  function autoplayVideo(el) {
    if (!el) return;
    el.muted = true;
    el.playsInline = true;
    try { var p = el.play(); if (p && p.catch) p.catch(function () {}); } catch (_) {}
  }

  // Snow over the backdrop. No global CSS means no @keyframes, so the layer
  // is a repeating PNG tile of flakes (snow-art.cjs, baked at build time:
  // Cobalt paints a gradient background once and never tiles it) moved by an
  // inline transform transition, the mechanism the focus zoom already relies
  // on on the TV. A loop moves the layer down exactly one tile, then jumps
  // back to the start; the pattern repeats per tile, so the jump is
  // invisible. One tile keeps the layer only a tile taller than the screen,
  // which matters for GPU memory on the TV. It is a single layer because
  // Cobalt redraws the whole screen every frame while the snow falls, and
  // each extra full-screen layer slowed every other animation on the TV.
  // tile is in 1080p px and must match snow-art.cjs.
  var SNOW_LAYERS = [
    { key: "snow", tile: 540, ms: 13500 }
  ];

  // live: the vm's list of mounted snow layers, so kickSnow can restart them.
  function snowNodes(h, scale, isRunning, live) {
    var art = root.AlvidaaNativeSnow;
    if (!art || typeof art !== "object") return [];
    return SNOW_LAYERS.filter(function (layer) {
      return typeof art[layer.key] === "string" && /^data:image\/png;base64,/.test(art[layer.key]);
    }).map(function (layer) {
      var tile = layer.tile * scale;
      return h("div", {
        key: layer.key,
        attrs: { "data-snow": layer.key, "aria-hidden": "true" },
        hook: {
          insert: function (vnode) {
            live.push(vnode.elm);
            fallLoop(vnode.elm, tile, layer.ms, isRunning);
          },
          destroy: function (vnode) {
            clearTimeout(vnode.elm && vnode.elm._snowTimer);
            var at = live.indexOf(vnode.elm);
            if (at >= 0) live.splice(at, 1);
          }
        },
        style: {
          position: "absolute", left: "0", top: -tile + "px",
          width: "100%", height: 1080 * scale + tile + "px",
          pointerEvents: "none", willChange: "transform",
          backgroundImage: "url(" + JSON.stringify(art[layer.key]) + ")",
          backgroundSize: tile + "px " + tile + "px",
          backgroundRepeat: "repeat"
        }
      });
    });
  }

  // Transform and transition are set on the element, not in the vnode style,
  // so re-renders never reset a fall in progress. While the launcher is not
  // running the layer rests and the timer only checks again.
  function fallLoop(el, fall, ms, isRunning) {
    if (!el || !el.style) return;
    function step() {
      el.style.transition = "none";
      el.style.transform = "translateY(0px)";
      void el.offsetHeight;
      if (isRunning()) {
        el.style.transition = "transform " + ms + "ms linear";
        el.style.transform = "translateY(" + fall + "px)";
      }
      el._snowTimer = setTimeout(step, ms);
    }
    el._snowStep = step;
    step();
  }

  function create(sdk) {
    var keys = (sdk && sdk.key && sdk.key.KEYMAP) || {};
    var numKeys = {};
    for (var d = 0; d <= 9; d++) {
      if (keys["NUM_" + d] != null) numKeys[keys["NUM_" + d]] = d;
    }

    function p2(n) { return (n < 10 ? "0" : "") + n; }
    // Ukrainian plural forms: one (1, 21, 31...), few (2-4, 22-24...), many (the rest).
    function plural(n, one, few, many) {
      var a = Math.abs(n) % 100, b = a % 10;
      if (a > 10 && a < 20) return many;
      if (b === 1) return one;
      if (b >= 2 && b <= 4) return few;
      return many;
    }
    // The engine this Home runs in carries no time zone database: its offset is
    // the zone's standard offset all year, so a bare new Date() reads an hour
    // slow whenever daylight saving is in force. The vendor SDK knows the TV's
    // real local time: datetime.getLocalDate() returns it in the UTC fields of
    // a Date (the stock screen saver formats it from there). Rebuild a Date
    // whose ordinary getters read that wall time, so the clock, the date line
    // and the idle drift need no other change. Anything unexpected falls back
    // to the engine's own time, which is what this Home showed before.
    function localNow() {
      var engine = new Date();
      try {
        var datetime = sdk && sdk.datetime;
        var local = datetime && typeof datetime.getLocalDate === "function"
          ? datetime.getLocalDate(engine) : null;
        if (local && typeof local.getUTCHours === "function" && !isNaN(local.getTime())) {
          return new Date(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(),
            local.getUTCHours(), local.getUTCMinutes(), local.getUTCSeconds(), local.getUTCMilliseconds());
        }
      } catch (error) { /* keep the engine's time */ }
      return engine;
    }
    function hue(value) {
      var h = 0, str = String(value || "");
      for (var i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 360;
      return h;
    }
    function brand(name) {
      var str = String(name || "");
      for (var i = 0; i < BRANDS.length; i++) {
        if (BRANDS[i][0].test(str)) return BRANDS[i][1];
      }
      return "hsl(" + hue(str) + ", 45%, 38%)";
    }
    function brandGlow(name, alpha) {
      var c = brand(name);
      var a = alpha != null ? alpha : 0.16;
      if (c && c.charAt(0) === "#" && c.length === 7) {
        var r = parseInt(c.slice(1, 3), 16);
        var g = parseInt(c.slice(3, 5), 16);
        var b = parseInt(c.slice(5, 7), 16);
        return "rgba(" + r + "," + g + "," + b + "," + a + ")";
      }
      return "rgba(56,189,248," + a + ")";
    }
    function signalFlag(value) {
      return value === 1 || value === "1" || value === true || value === "true";
    }
    function signalOf(input) {
      if (!input || typeof input !== "object") return false;
      // OR across JS SDK camelCase (hasSignal/isSignal) and MQTT snake_case
      // (has_signal/is_signal) plus bridge `signal`. On VIDAA, `is_signal` is 0
      // for non-active inputs while `has_signal`/`hasSignal` reflects presence
      // (findings 01 + 13 section 10).
      return signalFlag(input.hasSignal) || signalFlag(input.isSignal) ||
        signalFlag(input.has_signal) || signalFlag(input.is_signal) ||
        signalFlag(input.signal);
    }
    function text(value) { return typeof value === "string" ? value.trim() : ""; }
    // Some builds wrap the icon URL in a data:image trampoline.
    function unwrap(value) {
      if (typeof value !== "string") return "";
      var marker = "iconDownload";
      if (value.indexOf("data:image") === 0 && value.indexOf(marker) >= 0) {
        return value.slice(value.indexOf(marker) + marker.length);
      }
      return value;
    }
    function allowedIcon(value) {
      if (!value) return "";
      if (/^(var\/local\/storeAppIcon\/|file:\/\/\/|\/(?!\/)|data:image\/(png|jpeg|webp);base64,)/i.test(value)) {
        return value;
      }
      // The vendor's own icon host only. This is what the stock launcher and
      // the 75U8QTUK port load; nothing else is fetched.
      if (/^https:\/\/([a-z0-9-]+\.)*vidaahub\.com\//i.test(value)) return value;
      return "";
    }
    function allowedRaster(value) {
      if (typeof value !== "string" || !value) return "";
      if (/^data:image\/(png|jpeg|webp);base64,/i.test(value)) return value;
      return "";
    }
    function allowedInputArt(value) {
      if (typeof value !== "string" || !value) return "";
      if (/^(var\/local\/storeAppIcon\/|file:\/\/\/|\/(?!\/)|data:image\/(png|jpeg|webp|svg\+xml);base64,)/i.test(value)) {
        return value;
      }
      return "";
    }
    function readPref(key, fallback) {
      if (!sdk || !sdk.storage || typeof sdk.storage.get !== "function") return fallback;
      try {
        var raw = sdk.storage.get(key);
        if (raw === undefined || raw === null) return fallback;
        if (typeof raw === "string") {
          try {
            var parsed = JSON.parse(raw);
            return parsed !== undefined && parsed !== null ? parsed : fallback;
          } catch (_) {
            return raw;
          }
        }
        return raw;
      } catch (_) {
        return fallback;
      }
    }
    function writePref(key, val) {
      if (!sdk || !sdk.storage || typeof sdk.storage.set !== "function") return;
      try {
        sdk.storage.set(key, JSON.stringify(val));
      } catch (_) {}
    }
    // Store listings name some apps with a tagline ("Spotify: Music &
    // Podcast"); show only the part before ": ". Display only: hidden lists
    // and groups still match the full name the TV reports.
    function appLabel(name) {
      var full = String(name || "");
      var cut = full.indexOf(": ");
      return cut > 0 ? full.slice(0, cut).trim() : full;
    }
    function isTruthy(val) {
      return val === true || val === "true" || val === 1 || val === "1";
    }
    function inAppList(list, app) {
      if (!Array.isArray(list) || !list.length) return false;
      var id = String(app.appId).toLowerCase();
      var name = (app.appName || "").trim().toLowerCase();
      for (var i = 0; i < list.length; i++) {
        var item = String(list[i]).trim().toLowerCase();
        if (item === id || (name && item === name)) return true;
      }
      return false;
    }
    function inInputList(list, input) {
      if (!Array.isArray(list) || !list.length || !input || input.sourceId == null) return false;
      var id = String(input.sourceId).trim().toLowerCase();
      var name = text(input.name).toLowerCase();
      var rename = text(input.rename).toLowerCase();
      for (var i = 0; i < list.length; i++) {
        var item = String(list[i]).trim().toLowerCase();
        if (!item) continue;
        if (item === id || (name && item === name) || (rename && item === rename)) return true;
      }
      return false;
    }
    // Per-app tint (issue #56): the build bakes a dominant colour per icon,
    // luminance-capped at extraction (app-colours.cjs). The clamp here runs
    // too, because a map can also be hand-made — a white icon must never wash
    // the screen out regardless of where the map came from.
    var TINT_LUMINANCE_CAP = 0.5, TINT_MAX_OPACITY = 0.22;
    function luminanceOf(r, g, b) {
      return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    }
    function clampTint(hex) {
      var r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16),
        b = parseInt(hex.slice(5, 7), 16);
      var l = luminanceOf(r, g, b);
      if (!(l > TINT_LUMINANCE_CAP)) return hex.toLowerCase();
      var f = TINT_LUMINANCE_CAP / l;
      function pair(n) { var s = n.toString(16); return (s.length < 2 ? "0" : "") + s; }
      return "#" + pair(Math.floor(r * f)) + pair(Math.floor(g * f)) + pair(Math.floor(b * f));
    }

    return {
      name: "Launcher", // The shared shell's keep-alive list uses this name.
      data: function () {
        return {
          apps: [], sources: [],
          zone: "apps", dock: 0, app: 0, sys: 0,
          overlay: false, overlayIndex: 0,
          settings: false, settingsPage: "root", settingsIndex: 0,
          nameDraft: "", nameIndex: 0, nameSourceId: null,
          nameMode: "input", nameReturnIndex: 0, groupIndex: 0,
          now: localNow(), width: (root && root.innerWidth) || 1920,
          toast: "", toastUntil: 0,
          idle: false, idleAt: 0, idleFade: 1, nativeVideo: "",
          tintColour: "", tintOpacity: 0,
          autoSwitchId: null, autoSwitchName: "", autoSwitchAt: 0, autoSwitchMode: "",
          activeArt: "", activeArtId: null,
          outgoingArt: "", outgoingArtId: null,
          artIncomingOpacity: 1,
          outgoingArtOpacity: 1,
          appMenu: null, appMenuIndex: 0, moving: false, moveOrder: null, moveZone: "",
          prefs: {
            hiddenApps: [], onlyApps: [], hiddenInputs: [], inputOrder: [], appOrder: [],
            customNames: {}, lastUsed: null,
            autoSwitch: false, bootInput: "", recentOrder: true, recent: {},
            idleMinutes: 0, clock12h: false, wallpaper: "fjord", snow: false, groups: []
          }
        };
      },
      mounted: function () {
        var vm = this;
        if (sdk && sdk.message && typeof sdk.message.on === "function") {
          this._onStrResuming = function () { vm._bootSwitchPending = true; };
          sdk.message.on("o2n://sdk/str-resuming", this._onStrResuming);
        }
        this.start();
      },
      activated: function () {
        this.readPrefs();
        var wasRunning = this._running;
        this.start();
        this.routeFocus();
        if (wasRunning && this._platform && this._platform.refresh) {
          this._platform.refresh();
        }
      },
      deactivated: function () { this.stop(); },
      beforeDestroy: function () {
        if (this._onStrResuming && sdk && sdk.message && typeof sdk.message.off === "function") {
          sdk.message.off("o2n://sdk/str-resuming", this._onStrResuming);
          this._onStrResuming = null;
        }
        this.stop();
      },
      watch: {
        "$route": function () {
          this.routeFocus();
          if (this._platform && this._platform.refresh) this._platform.refresh();
        },
        dock: function () { this.syncArt(); },
        app: function () { this.syncTint(); },
        zone: function () { this.syncTint(); }
      },
      methods: {
        readPrefs: function () {
          // With a video baked in, the video is the backdrop until one is picked.
          var defaultWall = this.videoSource() ? "video" : "fjord";
          var savedWall = readPref("alvidaa_wallpaper", defaultWall);
          var savedBoot = readPref("alvidaa_boot_input", "");
          var bootInput = (savedBoot === false || savedBoot === null || savedBoot === undefined) ?
            "" : String(savedBoot).trim();
          this.prefs = {
            hiddenApps: readPref("alvidaa_hidden_apps", []),
            onlyApps: readPref("alvidaa_only_apps", []),
            hiddenInputs: readPref("alvidaa_hidden_inputs", []),
            inputOrder: readPref("alvidaa_input_order", []),
            appOrder: readPref("alvidaa_app_order", []),
            customNames: readPref("alvidaa_custom_names", {}),
            lastUsed: readPref("alvidaa_last_used", null),
            autoSwitch: isTruthy(readPref("alvidaa_auto_switch", false)),
            bootInput: bootInput,
            recentOrder: isTruthy(readPref("alvidaa_recent_order", true)),
            recent: readPref("alvidaa_recent", {}),
            idleMinutes: Number(readPref("alvidaa_idle_minutes", 0)) || 0,
            clock12h: isTruthy(readPref("alvidaa_clock_12h", false)),
            wallpaper: typeof savedWall === "string" && savedWall.trim() ? savedWall.trim() : defaultWall,
            snow: isTruthy(readPref("alvidaa_snow", false)),
            groups: readPref("alvidaa_groups", [])
          };
          if (this._lastData && this._lastData.apps) {
            this.apps = this.sortRecent(this.filterApps(this._lastData.apps));
          }
          if (this._lastData && this._lastData.sources &&
              (!this._managedSources || this.sources === this._managedSources)) {
            this.sources = this.sortInputs(this.filterInputs(this._lastData.sources));
            this._managedSources = this.sources;
          }
          this.clamp();
          this.syncArt();
          this.syncTint();
        },
        filterInputs: function (sources) {
          var vm = this;
          return (sources || []).filter(function (input) {
            if (!input || input.sourceId == null) return false;
            return vm.inputVisible(input);
          });
        },
        sortInputs: function (sources) {
          var list = (sources || []).filter(function (input) {
            return input && input.sourceId != null;
          });
          var order = this.prefs && this.prefs.inputOrder;
          if (!Array.isArray(order) || !order.length) return list;
          var pos = {};
          for (var i = 0; i < order.length; i++) {
            var key = String(order[i]).trim().toLowerCase();
            if (key && pos[key] == null) pos[key] = i;
          }
          var ranked = [];
          for (var j = 0; j < list.length; j++) {
            var sid = String(list[j].sourceId).trim().toLowerCase();
            ranked.push({
              input: list[j],
              rank: pos[sid] != null ? pos[sid] : order.length + j,
              index: j
            });
          }
          ranked.sort(function (a, b) {
            if (a.rank !== b.rank) return a.rank - b.rank;
            return a.index - b.index;
          });
          var out = [];
          for (var k = 0; k < ranked.length; k++) out.push(ranked[k].input);
          return out;
        },
        filterApps: function (apps) {
          var vm = this;
          var hidden = vm.prefs && vm.prefs.hiddenApps;
          var only = vm.prefs && vm.prefs.onlyApps;
          return (apps || []).filter(function (app) {
            if (!app || app.appId == null || !text(app.appName)) return false;
            var aid = String(app.appId);
            if (aid === "vidaa-home" || aid === "206") return false;
            if (Array.isArray(only) && only.length) {
              return inAppList(only, app);
            }
            if (Array.isArray(hidden) && hidden.length) {
              return !inAppList(hidden, app);
            }
            return true;
          });
        },
        sortRecent: function (apps) {
          var recent = this.prefs && this.prefs.recent;
          if (!this.prefs || !this.prefs.recentOrder || !recent ||
              typeof recent !== "object" || Array.isArray(recent)) return apps;
          var ranked = [];
          for (var i = 0; i < apps.length; i++) {
            ranked.push({
              app: apps[i],
              at: Number(recent[String(apps[i].appId)]) || 0,
              index: i
            });
          }
          ranked.sort(function (a, b) {
            if (a.at !== b.at) return b.at - a.at;
            return a.index - b.index;
          });
          var out = apps.concat();
          for (var j = 0; j < ranked.length; j++) out[j] = ranked[j].app;
          return out;
        },
        start: function () {
          this.readPrefs();
          if (this._running) return;
          this._running = true;
          this.kickSnow();
          if (!this._onVisible && root.document && typeof root.document.addEventListener === "function") {
            this._onVisible = this.kickSnowIfVisible.bind(this);
            root.document.addEventListener("visibilitychange", this._onVisible);
          }
          if (!this._bootSwitchInitialized) {
            this._bootSwitchInitialized = true;
            this._bootSwitchPending = true;
          }
          var vm = this;
          this._platform = root.AlvidaaNativePlatform(sdk, function (data) {
            var firstPayload = !vm._payloadReceived;
            vm._payloadReceived = true;
            if (data && data.resuming) vm._bootSwitchPending = true;
            // The native adapter can first emit an empty list while retrying.
            // Keep saved favorite slots until apps load or retries finish.
            vm._appsResolved = (Array.isArray(data.apps) && data.apps.length > 0) || !data.retrying;
            vm._lastData = data;
            vm.apps = vm.sortRecent(vm.filterApps(data.apps));
            vm.sources = vm.sortInputs(vm.filterInputs(data.sources));
            vm._managedSources = vm.sources;
            var liveKey = vm.sources.filter(signalOf).map(function (input) {
              return String(input.sourceId);
            }).join(",");
            if (firstPayload || liveKey !== vm._liveIds) {
              vm._liveIds = liveKey;
              vm.cancelIdle();
            }
            if (data.errors && data.errors.length) {
              vm.showToast(data.errors.join("; "));
            }
            vm.clamp();
            vm.syncArt();
            var rawSources = Array.isArray(data.sources) ? data.sources : [];
            var sourcesReady = rawSources.length > 0 || !data.retrying;
            if (vm._bootSwitchPending && sourcesReady) {
              vm._bootSwitchPending = false;
              var pinnedBoot = vm.resolveBootInput(rawSources);
              if (pinnedBoot) {
                for (var bi = 0; bi < vm.sources.length; bi++) {
                  if (vm.sources[bi].sourceId === pinnedBoot.sourceId) {
                    vm.dock = bi;
                    vm.syncArt();
                    break;
                  }
                }
                vm.startAutoSwitch(pinnedBoot, "boot");
              } else if (vm.prefs && vm.prefs.autoSwitch) {
                var liveSources = vm.sources.filter(signalOf);
                if (liveSources.length === 1) {
                  vm.startAutoSwitch(liveSources[0], "live");
                }
              }
            } else if (!firstPayload && vm.autoSwitchAt) {
              if (vm.autoSwitchMode === "boot") {
                var stillPresent = rawSources.some(function (src) {
                  return src && src.sourceId === vm.autoSwitchId;
                });
                if (!stillPresent) vm.cancelAutoSwitch();
              } else {
                var live = vm.sources.filter(signalOf);
                if (live.length !== 1 || live[0].sourceId !== vm.autoSwitchId) {
                  vm.cancelAutoSwitch();
                }
              }
            }
          });
          this._platform.start();
          this.syncNativeVideo();
          this._refreshTick = 0;
          this._clock = setInterval(function () {
            vm.now = localNow();
            var nowMs = Date.now();
            if (vm.idleAt && !vm.idle && nowMs >= vm.idleAt) {
              vm.enterIdle();
            }
            if (vm.autoSwitchAt && nowMs >= vm.autoSwitchAt) {
              vm.triggerAutoSwitch();
            }
            if (vm.toast && nowMs >= vm.toastUntil) {
              vm.toast = "";
              vm.toastUntil = 0;
            }
            vm._refreshTick = (vm._refreshTick || 0) + 1;
            if (vm._refreshTick >= REFRESH_INTERVAL_SEC) {
              vm._refreshTick = 0;
              if (!vm.idle && !vm.overlay && !vm.settings &&
                  vm._platform && typeof vm._platform.refresh === "function") {
                vm._platform.refresh();
              }
            }
          }, 1000);
          this._resize = function () { vm.width = (root && root.innerWidth) || 1920; };
          if (root.addEventListener) root.addEventListener("resize", this._resize);
          this.routeFocus();
          this._keyDown = function (event) {
            if (sdk.router.isCurrentPathEqualTo("/Launcher") && vm.keyDown(event.keyCode)) {
              event.stopPropagation();
              vm.announce();
            }
          };
          this._keyUp = function (event) {
            if (sdk.router.isCurrentPathEqualTo("/Launcher") && vm.keyUp(event.keyCode)) {
              event.stopPropagation();
            }
          };
          if (root.document && root.document.body) {
            root.document.body.addEventListener("key-down", this._keyDown);
            root.document.body.addEventListener("key-up", this._keyUp);
          }
          root.AlvidaaNativeActive = this;
        },
        // While an app is open a snow loop idles at the top of its tile, and
        // after Home returns it would wait out a whole fall (up to 13.5 s) for
        // its next tick, which reads as frozen. Restart every layer now.
        kickSnowIfVisible: function () {
          if (!root.document.hidden) this.kickSnow();
        },
        kickSnow: function () {
          (this._snowEls || []).forEach(function (el) {
            clearTimeout(el._snowTimer);
            if (el._snowStep) el._snowStep();
          });
        },
        stop: function () {
          this._running = false;
          if (this._onVisible && root.document && typeof root.document.removeEventListener === "function") {
            root.document.removeEventListener("visibilitychange", this._onVisible);
          }
          this._onVisible = null;
          this._payloadReceived = false;
          this._appsResolved = false;
          this.syncNativeVideo();
          if (this._platform) this._platform.stop();
          clearInterval(this._clock);
          if (this._autoSwitchTimer) {
            clearTimeout(this._autoSwitchTimer);
            this._autoSwitchTimer = null;
          }
          if (this._artTimer) {
            clearTimeout(this._artTimer);
            this._artTimer = null;
          }
          if (this._artTickTimer) {
            clearTimeout(this._artTickTimer);
            this._artTickTimer = null;
          }
          this.activeArt = "";
          this.activeArtId = null;
          this.outgoingArt = "";
          this.outgoingArtId = null;
          this.artIncomingOpacity = 1;
          this.outgoingArtOpacity = 1;
          this.autoSwitchAt = 0;
          this.autoSwitchId = null;
          this.autoSwitchName = "";
          this.autoSwitchMode = "";
          this.idle = false;
          this.idleFade = 1;
          this.idleAt = 0;
          this._liveIds = "";
          this.tintColour = "";
          this.tintOpacity = 0;
          if (this._idleFadeTimer) {
            clearTimeout(this._idleFadeTimer);
            this._idleFadeTimer = null;
          }
          this.cancelHold();
          this.appMenu = null;
          if (this.moving) this.endMove(false);
          if (root.document && root.document.body) {
            root.document.body.removeEventListener("key-down", this._keyDown);
            root.document.body.removeEventListener("key-up", this._keyUp);
          }
          if (root.removeEventListener) root.removeEventListener("resize", this._resize);
          if (root.AlvidaaNativeActive === this) root.AlvidaaNativeActive = null;
        },
        routeFocus: function () {
          // [custom] apps is now the landing view; inputs move one step up.
          this.zone = "apps";
          this.overlay = false;
          this.cancelHold();
          this.appMenu = null;
          if (this.moving) this.endMove(false);
          this.closeSettings();
          this.dock = this.smartIndex();
          this.app = 0;
          this.sys = 0;
          this.syncArt();
          this.syncTint();
          this.armIdle();
        },
        smartIndex: function () {
          if (this.prefs && this.prefs.bootInput) {
            for (var b = 0; b < this.sources.length; b++) {
              if (this.isBootInput(this.sources[b])) return b;
            }
          }
          for (var i = 0; i < this.sources.length; i++) {
            if (signalOf(this.sources[i])) return i;
          }
          var last = this.prefs && this.prefs.lastUsed;
          if (last != null && this.sources.length) {
            var lastStr = String(last);
            for (var j = 0; j < this.sources.length; j++) {
              if (String(this.sources[j].sourceId) === lastStr) return j;
            }
          }
          return 0;
        },
        sourceName: function (input) {
          var custom = this.prefs && this.prefs.customNames;
          if (custom && typeof custom === "object") {
            var sid = input.sourceId != null ? String(input.sourceId) : "";
            if (sid && text(custom[sid])) return text(custom[sid]);
            if (sid && text(custom[sid.toLowerCase()])) return text(custom[sid.toLowerCase()]);
            var lookupKeys = [input.name, input.deviceName, input.displayname2,
              input.displayname, input.displayName, input.rename];
            for (var k = 0; k < lookupKeys.length; k++) {
              var val = text(lookupKeys[k]);
              if (!val) continue;
              if (text(custom[val.toLowerCase()])) return text(custom[val.toLowerCase()]);
              if (text(custom[val])) return text(custom[val]);
            }
          }
          function normPort(s) { return String(s || "").toLowerCase().replace(/[\s_-]+/g, ""); }
          var portNameNorm = normPort(input.name);
          var portIdNorm = normPort(input.sourceId);
          function isMeaningful(val) {
            var v = text(val);
            if (!v || /^[A-Z]{2,4}[0-9]{4,}$/.test(v)) return false;
            var vn = normPort(v);
            if (portNameNorm && vn === portNameNorm) return false;
            if (portIdNorm && vn === portIdNorm) return false;
            return true;
          }
          // Explicit TV custom rename beats generic port echoes; otherwise prefer
          // CEC deviceName, MQTT displayname2, or displayname/displayName.
          var ordered = [input.rename, input.deviceName, input.displayname2,
            input.displayname, input.displayName];
          var resolved = "";
          for (var c = 0; c < ordered.length; c++) {
            if (isMeaningful(ordered[c])) { resolved = text(ordered[c]); break; }
          }
          if (!resolved) {
            resolved = text(input.deviceName) || text(input.displayname2) ||
              text(input.displayname) || text(input.displayName) ||
              text(input.rename) || text(input.name) || String(input.sourceId);
          }
          if (/^[A-Z]{2,4}[0-9]{4,}$/.test(resolved) && sdk.i18n && sdk.i18n.t) {
            try {
              var translated = sdk.i18n.t(resolved);
              if (translated && translated !== resolved) return translated;
            } catch (_) { return text(input.name) || resolved; }
            return text(input.name) || resolved;
          }
          return resolved;
        },
        // Clean display title: strips trailing vendor arrow symbols like "TV Channels▶"
        // only visually in hero/cards while keeping sourceName() exact for contracts.
        cleanDisplayName: function (raw) {
          return String(raw || "").replace(/[\u25b6\u25ba\u25b8]+$/g, "").trim() || String(raw || "");
        },
        // An owner-supplied icon (app-icons.cjs, baked at build time) wins
        // over the TV's own, matched by the app name.
        customAppIcon: function (name) {
          var table = root.AlvidaaNativeAppIcons;
          var label = text(name).toLowerCase();
          if (!table || !table.icons || !label) return "";
          var rules = table.rules || [];
          for (var i = 0; i < rules.length; i++) {
            var pattern = null;
            try { pattern = new RegExp(rules[i][0], "i"); } catch (_) { pattern = null; }
            if (pattern && pattern.test(label)) return allowedIcon(table.icons[rules[i][1]]);
          }
          return "";
        },
        appIcon: function (app) {
          var custom = this.customAppIcon(app.appName);
          if (custom) return custom;
          var candidates = [app.img, app.presetImg, app.icon, app.appIcon,
            app.icon_local_url, app.iconLocalUrl, app.localIcon,
            app.httpIcon, app.icon_web_url];
          var icon = "";
          for (var i = 0; i < candidates.length && !icon; i++) {
            icon = allowedIcon(unwrap(candidates[i]));
          }
          return icon.indexOf("var/local/storeAppIcon/") === 0 ? "file:///hisenseUI/" + icon : icon;
        },
        appColourFor: function (icon) {
          var map = root.AlvidaaNativeAppColours;
          if (!map || typeof map !== "object" || !icon) return "";
          var value = String(icon);
          var base = value.slice(value.lastIndexOf("/") + 1);
          var colour = map[base] != null ? map[base] : map[value];
          if (typeof colour !== "string" || !/^#[0-9a-fA-F]{6}$/.test(colour)) return "";
          return clampTint(colour);
        },
        syncTint: function () {
          var colour = "";
          if (this.zone === "apps") {
            var item = this.appItems()[this.app];
            if (item && item.kind === "app") colour = this.appColourFor(item.icon);
          }
          if (colour) this.tintColour = colour;
          this.tintOpacity = colour ? 1 : 0;
        },
        dockItems: function () {
          if (!this.moving || this.moveZone !== "dock") return this.sources;
          return this.orderBy(this.sources, this.moveOrder, "sourceId");
        },
        appItems: function () {
          // [custom] The apps row is a full gallery of installed apps
          // (recent-sorted unless the owner moved apps), on one sliding track.
          // Settings & Launcher moved to their own third band (see systemItems).
          var items = [];
          var order = this.moving && this.moveZone === "apps" ? this.moveOrder :
            (this.prefs && this.prefs.appOrder);
          var apps = this.orderBy(this.apps || [], order, "appId");
          for (var i = 0; i < apps.length; i++) {
            var app = apps[i];
            var custom = this.customAppIcon(app.appName);
            items.push({
              kind: "app",
              appId: app.appId,
              app: app,
              label: appLabel(app.appName),
              icon: custom || this.appIcon(app),
              glass: !!custom,
              glyph: "\u25A6",
              sub: ""
            });
          }
          return items;
        },
        // [custom] The third band: Settings & Launcher, split off the apps row.
        systemItems: function () {
          return [
            { kind: "settings", label: "\u041d\u0430\u043b\u0430\u0448\u0442\u0443\u0432\u0430\u043d\u043d\u044f", glyph: "\u2699", sub: "\u043d\u0430\u043b\u0430\u0448\u0442\u0443\u0432\u0430\u043d\u043d\u044f \u0422\u0412" },
            { kind: "launcher", label: "\u0413\u043e\u043b\u043e\u0432\u043d\u0438\u0439 \u0435\u043a\u0440\u0430\u043d", glyph: "\u2630", sub: "\u043d\u0430\u043b\u0430\u0448\u0442\u0443\u0432\u0430\u043d\u043d\u044f \u0433\u043e\u043b\u043e\u0432\u043d\u043e\u0433\u043e \u0435\u043a\u0440\u0430\u043d\u0430", accent: "#38bdf8" }
          ];
        },
        // The first tile on screen; focus rides the third slot.
        rowStart: function (count, index) {
          if (count <= ROW_VISIBLE) return 0;
          return Math.max(0, Math.min(index - 2, count - ROW_VISIBLE));
        },
        dockStart: function () { return this.rowStart(this.dockItems().length, this.dock); },
        appStart: function () { return this.rowStart(this.appItems().length, this.app); },
        // Items whose id is in `order` come first, in that order; the rest keep
        // their current order. Used for the apps row (alvidaa_app_order, which
        // the overlay ignores) and for the live order while a row is moving.
        orderBy: function (list, order, idKey) {
          if (!Array.isArray(order) || !order.length) return list;
          var byId = {}, used = {}, out = [];
          for (var i = 0; i < list.length; i++) byId[String(list[i][idKey])] = list[i];
          for (var j = 0; j < order.length; j++) {
            var id = String(order[j]);
            if (byId[id] && !used[id]) { used[id] = true; out.push(byId[id]); }
          }
          for (var k = 0; k < list.length; k++) {
            if (!used[String(list[k][idKey])]) out.push(list[k]);
          }
          return out;
        },
        rowItems: function (zone) { return zone === "dock" ? this.dockItems() : this.appItems(); },
        rowItemId: function (zone, item) { return String(zone === "dock" ? item.sourceId : item.appId); },
        rowIndexKey: function (zone) { return zone === "dock" ? "dock" : "app"; },
        // ---- long OK on an app or an input: Move / Hide from Home -------------
        // The TV listener calls keyDown/keyUp; handleKey stays the plain
        // one-event-per-press path the tests drive. A short press acts on
        // key-up. If this firmware never sends key-up, the hold timer decides:
        // repeated OK key-downs mean held (menu), none means a tap.
        // The Settings row has no menu: hiding its Launcher door would lock
        // the owner out of Home settings.
        canHold: function () {
          if (this.idle || this.settings || this.overlay || this.appMenu || this.moving) return false;
          if (this.autoSwitchAt) return false;
          if (this.zone === "dock") return Boolean(this.dockItems()[this.dock]);
          if (this.zone !== "apps") return false;
          var item = this.appItems()[this.app];
          return Boolean(item && item.kind === "app");
        },
        keyDown: function (code) {
          if (code === keys.ENTER) {
            var now = Date.now();
            var gap = now - (this._lastEnterAt || 0);
            this._lastEnterAt = now;
            if (this._hold) { this._hold.repeats++; return true; }
            // The OK that opened the menu may still be repeating.
            if (this._holdTail && gap < 250) return true;
            this._holdTail = false;
            if (this.canHold()) { this.beginHold(); return true; }
          } else {
            this.cancelHold();
          }
          return this.handleKey(code);
        },
        keyUp: function (code) {
          // Any key-up proves this firmware sends them, so a later OK hold
          // with no auto-repeat is still read as a hold.
          this._keyUpSeen = true;
          if (code !== keys.ENTER) return false;
          this._holdTail = false;
          var hold = this._hold;
          if (!hold) return false;
          this.cancelHold();
          this.activate();
          return true;
        },
        beginHold: function () {
          var vm = this;
          this.armIdle();
          this._hold = {
            repeats: 0,
            timer: setTimeout(function () { vm.holdTimeout(); }, HOLD_MS)
          };
        },
        cancelHold: function () {
          if (this._hold) clearTimeout(this._hold.timer);
          this._hold = null;
        },
        holdTimeout: function () {
          var hold = this._hold;
          if (!hold) return;
          this._hold = null;
          if (hold.repeats > 0 || this._keyUpSeen) {
            var zone = this.zone;
            var item = this.rowItems(zone)[this[this.rowIndexKey(zone)]];
            if (!item) return;
            this.appMenu = {
              zone: zone, id: this.rowItemId(zone, item),
              label: zone === "dock" ? this.sourceName(item) : item.label
            };
            this.appMenuIndex = 0;
            this._holdTail = true;
            this.announce();
          } else {
            this.activate();
          }
        },
        // The long-OK menu's rows. An app the TV marks removable also gets
        // Delete, which asks to confirm first with Cancel preselected.
        appMenuChoices: function () {
          var menu = this.appMenu;
          if (!menu) return [];
          if (menu.confirm) {
            return [
              { id: "remove-yes", label: "\u0412\u0438\u0434\u0430\u043b\u0438\u0442\u0438", speak: "Uninstall" },
              { id: "cancel", label: "\u0421\u043a\u0430\u0441\u0443\u0432\u0430\u0442\u0438", speak: "Cancel" }
            ];
          }
          var out = [
            { id: "move", label: "\u041f\u0435\u0440\u0435\u043c\u0456\u0441\u0442\u0438\u0442\u0438", speak: "Move" }
          ];
          if (menu.zone === "dock") out.push({ id: "rename", label: "\u041f\u0435\u0440\u0435\u0439\u043c\u0435\u043d\u0443\u0432\u0430\u0442\u0438", speak: "Rename" });
          out = out.concat([
            { id: "hide", label: "\u041f\u0440\u0438\u0431\u0440\u0430\u0442\u0438 \u0437 \u0433\u043e\u043b\u043e\u0432\u043d\u043e\u0433\u043e \u0435\u043a\u0440\u0430\u043d\u0430", speak: "Hide from Home" }
          ]);
          var platform = this._platform;
          if (menu.zone === "apps" && platform && typeof platform.canRemoveApp === "function" &&
              typeof platform.removeApp === "function" && platform.canRemoveApp(menu.id)) {
            out.push({ id: "remove", label: "\u0412\u0438\u0434\u0430\u043b\u0438\u0442\u0438", speak: "Uninstall" });
          }
          return out;
        },
        chooseAppMenu: function () {
          var menu = this.appMenu;
          if (!menu) return;
          var choice = this.appMenuChoices()[this.appMenuIndex];
          if (!choice) return;
          if (choice.id === "remove") {
            this.appMenu = { zone: menu.zone, id: menu.id, label: menu.label, confirm: true };
            this.appMenuIndex = 1;
            this.announce();
            return;
          }
          this.appMenu = null;
          if (choice.id === "cancel") return;
          if (choice.id === "remove-yes") {
            try {
              this._platform.removeApp(menu.id);
              this.showToast("\u0412\u0438\u0434\u0430\u043b\u044f\u0454\u043c\u043e " + menu.label, 4000);
            } catch (error) {
              this.showToast(error && error.message ? error.message : String(error));
            }
            return;
          }
          var vm = this;
          if (choice.id === "move") {
            this.moveOrder = this.rowItems(menu.zone).map(function (item) {
              return vm.rowItemId(menu.zone, item);
            });
            this.moveZone = menu.zone;
            this._moveFrom = menu.id;
            this.moving = true;
            this.showToast("\u2039 \u203a \u043f\u0435\u0440\u0435\u0441\u0443\u043d\u0443\u0442\u0438 \u00b7 OK: \u043f\u043e\u0441\u0442\u0430\u0432\u0438\u0442\u0438 \u00b7 \u041d\u0430\u0437\u0430\u0434: \u0441\u043a\u0430\u0441\u0443\u0432\u0430\u0442\u0438", 4000);
            return;
          }
          if (menu.zone === "dock") {
            var input = null;
            for (var i = 0; i < this.sources.length; i++) {
              if (String(this.sources[i].sourceId) === menu.id) { input = this.sources[i]; break; }
            }
            if (!input) return;
            if (choice.id === "rename") {
              // The same editor and alvidaa_custom_names as Settings > Inputs;
              // saving or Back returns to Home, not to the settings page.
              this.openLauncherSettings();
              this.openNameEditor(input);
              this._nameFromHome = true;
              return;
            }
            this.toggleInputVisible(input); // refuses to hide the last input
            if (!this.inputVisible(input)) {
              this.showToast(menu.label + " \u043f\u0440\u0438\u0445\u043e\u0432\u0430\u043d\u043e \u00b7 \u043f\u043e\u043a\u0430\u0437\u0430\u0442\u0438 \u0437\u043d\u043e\u0432\u0443: \u0413\u043e\u043b\u043e\u0432\u043d\u0438\u0439 \u0435\u043a\u0440\u0430\u043d \u203a \u0412\u0445\u043e\u0434\u0438", 4000);
            }
            return;
          }
          var app = this.appById(menu.id);
          if (!app) return;
          var only = this.prefs && this.prefs.onlyApps;
          if (Array.isArray(only) && only.length) {
            this.showToast("\u0434\u0456\u0454 \u0441\u043f\u0438\u0441\u043e\u043a \u00ab\u0422\u0456\u043b\u044c\u043a\u0438 \u0432\u0438\u0431\u0440\u0430\u043d\u0456\u00bb, \u043f\u0440\u0438\u0445\u043e\u0432\u0430\u0442\u0438 \u043d\u0435 \u0432\u0438\u0439\u0434\u0435");
            return;
          }
          this.toggleAppVisible(app);
          this.showToast(menu.label + " \u043f\u0440\u0438\u0445\u043e\u0432\u0430\u043d\u043e \u00b7 \u043f\u043e\u043a\u0430\u0437\u0430\u0442\u0438 \u0437\u043d\u043e\u0432\u0443: \u0413\u043e\u043b\u043e\u0432\u043d\u0438\u0439 \u0435\u043a\u0440\u0430\u043d \u203a \u0417\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043a\u0438", 4000);
        },
        moveItem: function (dir) {
          var key = this.rowIndexKey(this.moveZone);
          var order = this.moveOrder ? this.moveOrder.slice() : [];
          var at = this[key], to = at + dir;
          if (to < 0 || to >= order.length) return;
          var t = order[at];
          order[at] = order[to];
          order[to] = t;
          this.moveOrder = order;
          this[key] = to;
        },
        endMove: function (commit) {
          var order = this.moveOrder, from = this._moveFrom, zone = this.moveZone;
          if (this.moving) this.toastUntil = 0; // drop the move hint with the move
          this.moving = false;
          this.moveOrder = null;
          this.moveZone = "";
          this._moveFrom = null;
          if (commit && order) {
            if (zone === "dock") {
              // Hidden inputs keep a place after the visible ones, so the
              // Settings > Inputs reorder page still lists every port.
              var rest = this.allInputs().map(function (input) { return String(input.sourceId); })
                .filter(function (id) { return order.indexOf(id) < 0; });
              writePref("alvidaa_input_order", order.concat(rest));
            } else {
              writePref("alvidaa_app_order", order);
            }
            this.readPrefs();
            return;
          }
          var items = this.rowItems(zone), key = this.rowIndexKey(zone);
          for (var i = 0; i < items.length; i++) {
            if (this.rowItemId(zone, items[i]) === from) { this[key] = i; break; }
          }
          this.clamp();
        },
        resetAppOrder: function () {
          writePref("alvidaa_app_order", []);
          this.readPrefs();
          this.clamp();
        },
        // --- groups in the apps overlay (issue #57) ---------------------------
        appById: function (id) {
          var key = String(id);
          for (var i = 0; i < this.apps.length; i++) {
            if (String(this.apps[i].appId) === key) return this.apps[i];
          }
          return null;
        },
        overlayGroups: function () {
          var config = this.prefs && this.prefs.groups;
          if (!Array.isArray(config) || !config.length) return null;
          var lists = [], claimed = {};
          for (var i = 0; i < config.length; i++) {
            var entry = config[i];
            if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
            if (!text(entry.name)) continue;
            var ids = Array.isArray(entry.apps) ? entry.apps : [];
            var apps = [];
            for (var j = 0; j < ids.length; j++) {
              var app = this.appById(ids[j]);
              if (app && !claimed[String(app.appId)]) {
                claimed[String(app.appId)] = true;
                apps.push(app);
              }
            }
            if (apps.length) lists.push({ name: text(entry.name), apps: apps });
          }
          var rest = [];
          for (var k = 0; k < this.apps.length; k++) {
            if (!claimed[String(this.apps[k].appId)]) rest.push(this.apps[k]);
          }
          if (rest.length) lists.push({ name: "\u0406\u043d\u0448\u0456 \u0437\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043a\u0438", apps: rest });
          return lists.length ? lists : null;
        },
        overlayList: function () {
          var groups = this.overlayGroups();
          if (!groups) return this.apps;
          var out = this.apps.slice(0, 0);
          for (var i = 0; i < groups.length; i++) out = out.concat(groups[i].apps);
          return out;
        },
        overlaySpans: function () {
          var groups = this.overlayGroups();
          if (!groups) return null;
          var spans = [], start = 0;
          for (var i = 0; i < groups.length; i++) {
            spans.push({ name: groups[i].name, start: start, count: groups[i].apps.length });
            start += groups[i].apps.length;
          }
          return spans;
        },
        overlayLayout: function () {
          var groups = this.overlayGroups();
          if (!groups) return null;
          var rows = [], index = 0;
          for (var g = 0; g < groups.length; g++) {
            rows.push({ header: groups[g].name });
            for (var i = 0; i < groups[g].apps.length; i += OVERLAY_COLS) {
              rows.push({ cells: groups[g].apps.slice(i, i + OVERLAY_COLS), start: index + i });
            }
            index += groups[g].apps.length;
          }
          return rows;
        },
        clamp: function () {
          var dockLen = this.dockItems().length;
          this.dock = dockLen > 0 ? Math.max(0, Math.min(this.dock, dockLen - 1)) : 0;
          var appLen = this.appItems().length;
          this.app = appLen > 0 ? Math.max(0, Math.min(this.app, appLen - 1)) : 0;
          var sysLen = this.systemItems().length;
          this.sys = sysLen > 0 ? Math.max(0, Math.min(this.sys, sysLen - 1)) : 0;
          var overlayLen = this.overlayList().length;
          this.overlayIndex = overlayLen > 0 ? Math.max(0, Math.min(this.overlayIndex, overlayLen - 1)) : 0;
          if (this.settings) {
            if (this.settingsPage === "name") {
              this.nameIndex = Math.max(0, Math.min(this.nameIndex, KB_CELLS.length - 1));
            } else {
              var rows = this.settingsRows();
              this.settingsIndex = rows.length ?
                Math.max(0, Math.min(this.settingsIndex, rows.length - 1)) : 0;
            }
          }
        },
        showToast: function (msg, ms) {
          if (!msg) return;
          this.toast = String(msg);
          this.toastUntil = Date.now() + (typeof ms === "number" ? ms : 2500);
        },
        inputArtFor: function (input) {
          if (!input) return "";
          var artMap = root.AlvidaaNativeInputArt;
          var raw = null;
          if (artMap) {
            raw = artMap[String(input.sourceId)];
            if (raw == null) {
              var port = text(input.name).toLowerCase();
              if (port) raw = artMap[port];
            }
            if (raw == null) {
              var display = text(this.sourceName(input)).toLowerCase();
              if (display) raw = artMap[display];
            }
          }
          if (raw != null) return raw;
          return "";
        },
        deviceArtName: function (name) {
          var table = root.AlvidaaNativeDeviceArt;
          var label = text(name).toLowerCase();
          if (!label) return "";
          var rules = (table && table.rules) || [];
          for (var i = 0; i < rules.length; i++) {
            var pattern = null;
            try { pattern = new RegExp(rules[i][0], "i"); } catch (_) { pattern = null; }
            if (pattern && pattern.test(label)) return rules[i][1];
          }
          return (table && table.fallback) || "";
        },
        // Cobalt-safe raster PNG hardware render lookup (never SVG — findings 13 §8).
        deviceArtPngMatch: function (name) {
          var table = root.AlvidaaNativeDeviceArt;
          if (!table || !table.pngs || typeof table.pngs !== "object") return "";
          var label = text(name).toLowerCase();
          if (!label) return "";
          var rules = table.pngRules || [];
          for (var i = 0; i < rules.length; i++) {
            var pattern = null;
            try { pattern = new RegExp(rules[i][0], "i"); } catch (_) { pattern = null; }
            if (pattern && pattern.test(label)) return rules[i][1];
          }
          return "";
        },
        deviceArtPng: function (name) {
          var table = root.AlvidaaNativeDeviceArt;
          if (!table || !table.pngs || typeof table.pngs !== "object") return "";
          var asset = this.deviceArtPngMatch(name) || table.pngFallback || "";
          return asset ? allowedRaster(table.pngs[asset]) : "";
        },
        // Match the owner's display label first, then fall back to raw CEC / TV
        // fields so a custom port label like "Living Room" still gets PS5/Fire TV art.
        deviceArtPngForInput: function (input, displayLabel) {
          var table = root.AlvidaaNativeDeviceArt;
          if (!table || !table.pngs || typeof table.pngs !== "object") return "";
          var candidates = [displayLabel || this.sourceName(input)];
          if (input && typeof input === "object") {
            candidates.push(input.deviceName, input.displayname2,
              input.displayname, input.displayName, input.rename, input.name);
          }
          var asset = "";
          for (var i = 0; i < candidates.length && !asset; i++) {
            asset = this.deviceArtPngMatch(candidates[i]);
          }
          if (!asset) asset = table.pngFallback || "";
          return asset ? allowedRaster(table.pngs[asset]) : "";
        },
        // An owner symbol (input-symbols/, baked by device-art.cjs) for the
        // input, or "" to keep the hardware render. Same candidates and order
        // as deviceArtPngForInput; a symbol-only rule (Steam) counts only when
        // its symbol was baked.
        deviceSymbolForInput: function (input, displayLabel) {
          var table = root.AlvidaaNativeDeviceArt;
          var symbols = table && table.symbols;
          if (!symbols || typeof symbols !== "object") return "";
          var candidates = [displayLabel || this.sourceName(input)];
          if (input && typeof input === "object") {
            candidates.push(input.deviceName, input.displayname2,
              input.displayname, input.displayName, input.rename, input.name);
          }
          var symbolRules = table.symbolRules || [];
          for (var i = 0; i < candidates.length; i++) {
            var label = text(candidates[i]).toLowerCase();
            if (!label) continue;
            for (var j = 0; j < symbolRules.length; j++) {
              var pattern = null;
              try { pattern = new RegExp(symbolRules[j][0], "i"); } catch (_) { pattern = null; }
              if (pattern && pattern.test(label) && symbols[symbolRules[j][1]]) {
                return allowedRaster(symbols[symbolRules[j][1]]);
              }
            }
            var asset = this.deviceArtPngMatch(label);
            if (asset) return symbols[asset] ? allowedRaster(symbols[asset]) : "";
          }
          var fallback = table.pngFallback;
          return fallback && symbols[fallback] ? allowedRaster(symbols[fallback]) : "";
        },
        doorSymbol: function (kind) {
          var table = root.AlvidaaNativeDeviceArt;
          if (!table || !table.doorSymbols || typeof table.doorSymbols !== "object") return "";
          return allowedRaster(table.doorSymbols[kind]);
        },
        doorArtPng: function (kind) {
          var table = root.AlvidaaNativeDeviceArt;
          if (!table || !table.doors || typeof table.doors !== "object") return "";
          return allowedRaster(table.doors[kind]);
        },
        syncArt: function () {
          var artMap = root.AlvidaaNativeInputArt;
          if (!artMap) {
            this.activeArt = "";
            this.activeArtId = null;
            this.outgoingArt = "";
            this.outgoingArtId = null;
            this.artIncomingOpacity = 1;
            this.outgoingArtOpacity = 1;
            return;
          }
          var items = this.dockItems();
          var focusInput = items[this.dock];
          var rawArt = this.inputArtFor(focusInput);
          var targetArt = allowedInputArt(rawArt);
          var targetId = focusInput ? String(focusInput.sourceId) : null;

          if (targetId === this.activeArtId && targetArt === this.activeArt) return;

          if (this.activeArt && this.activeArt !== targetArt) {
            this.outgoingArt = this.activeArt;
            this.outgoingArtId = this.activeArtId;
            this.outgoingArtOpacity = 1;
            this.activeArt = targetArt;
            this.activeArtId = targetId;
            this.artIncomingOpacity = targetArt ? 0 : 1;
            if (this._artTickTimer) clearTimeout(this._artTickTimer);
            if (this._artTimer) clearTimeout(this._artTimer);
            var vm = this;
            if (typeof setTimeout === "function") {
              this._artTickTimer = setTimeout(function () {
                if (targetArt) vm.artIncomingOpacity = 1;
                else vm.outgoingArtOpacity = 0;
                vm._artTickTimer = null;
              }, 16);
            }
            if (typeof setTimeout === "function") {
              this._artTimer = setTimeout(function () {
                vm.outgoingArt = "";
                vm.outgoingArtId = null;
                vm.outgoingArtOpacity = 1;
                vm._artTimer = null;
              }, 300);
            }
          } else {
            this.activeArt = targetArt;
            this.activeArtId = targetId;
            this.artIncomingOpacity = 1;
          }
        },
        isBootInput: function (input) {
          var target = this.prefs && this.prefs.bootInput;
          if (!target || !input || input.sourceId == null) return false;
          return String(input.sourceId).trim().toLowerCase() === String(target).trim().toLowerCase();
        },
        resolveBootInput: function (sources) {
          var target = this.prefs && this.prefs.bootInput;
          if (!target) return null;
          var list = sources || this.allInputs();
          var needle = String(target).trim().toLowerCase();
          for (var i = 0; i < list.length; i++) {
            var src = list[i];
            if (src && src.sourceId != null &&
                String(src.sourceId).trim().toLowerCase() === needle) {
              return src;
            }
          }
          return null;
        },
        bootInputLabel: function () {
          var target = this.prefs && this.prefs.bootInput;
          if (!target) return "\u0432\u0438\u043c\u043a.";
          var match = this.resolveBootInput();
          return match ? this.cleanDisplayName(this.sourceName(match)) : String(target);
        },
        cycleBootInput: function (dir) {
          var all = this.allInputs();
          var choices = [""];
          for (var i = 0; i < all.length; i++) {
            if (all[i] && all[i].sourceId != null) choices.push(String(all[i].sourceId));
          }
          var cur = (this.prefs && this.prefs.bootInput) || "";
          var curLower = cur.trim().toLowerCase();
          var at = 0;
          for (var j = 0; j < choices.length; j++) {
            if (choices[j].trim().toLowerCase() === curLower) { at = j; break; }
          }
          var next = choices[(at + (dir < 0 ? choices.length - 1 : 1)) % choices.length];
          writePref("alvidaa_boot_input", next);
          this.readPrefs();
        },
        startAutoSwitch: function (input, mode) {
          if (!input || input.sourceId == null) return;
          if (this._autoSwitchTimer) {
            clearTimeout(this._autoSwitchTimer);
            this._autoSwitchTimer = null;
          }
          var kind = mode || "live";
          var delayMs = kind === "boot" ? 3000 : 3500;
          this.autoSwitchMode = kind;
          this.autoSwitchId = input.sourceId;
          this.autoSwitchName = this.cleanDisplayName(this.sourceName(input));
          this.autoSwitchAt = Date.now() + delayMs;
          var vm = this;
          if (typeof setTimeout === "function") {
            this._autoSwitchTimer = setTimeout(function () {
              vm.triggerAutoSwitch();
            }, delayMs);
          }
        },
        triggerAutoSwitch: function () {
          if (!this.autoSwitchAt || this.autoSwitchId == null) return;
          var sid = this.autoSwitchId;
          this.autoSwitchAt = 0;
          this.autoSwitchId = null;
          this.autoSwitchName = "";
          this.autoSwitchMode = "";
          if (this._autoSwitchTimer) {
            clearTimeout(this._autoSwitchTimer);
            this._autoSwitchTimer = null;
          }
          var vm = this;
          this.run(function () { return vm._platform.changeSource(sid); });
        },
        cancelAutoSwitch: function () {
          if (this.autoSwitchAt) {
            this.autoSwitchAt = 0;
            this.autoSwitchId = null;
            this.autoSwitchName = "";
            this.autoSwitchMode = "";
            if (this._autoSwitchTimer) {
              clearTimeout(this._autoSwitchTimer);
              this._autoSwitchTimer = null;
            }
            this.showToast("\u0430\u0432\u0442\u043e\u043f\u0435\u0440\u0435\u043c\u0438\u043a\u0430\u043d\u043d\u044f \u0441\u043a\u0430\u0441\u043e\u0432\u0430\u043d\u043e");
          }
        },
        // --- idle screen (issue #58) -----------------------------------------
        armIdle: function () {
          var minutes = this.prefs ? Number(this.prefs.idleMinutes) || 0 : 0;
          this.idleAt = minutes > 0 ? Date.now() + minutes * 60000 : 0;
          return this.idleAt;
        },
        enterIdle: function () {
          if (this.idle || !this.idleAt) return;
          this.idle = true;
          this.idleAt = 0;
          this.idleFade = 0;
          var vm = this;
          if (typeof setTimeout === "function") {
            this._idleFadeTimer = setTimeout(function () {
              vm.idleFade = 1;
              vm._idleFadeTimer = null;
            }, 16);
          } else {
            this.idleFade = 1;
          }
        },
        cancelIdle: function () {
          if (this._idleFadeTimer) {
            clearTimeout(this._idleFadeTimer);
            this._idleFadeTimer = null;
          }
          this.idle = false;
          this.idleFade = 1;
          return this.armIdle();
        },
        cycleIdle: function (dir) {
          var at = IDLE_STEPS.indexOf(Number(this.prefs.idleMinutes) || 0);
          if (at < 0) at = 0;
          writePref("alvidaa_idle_minutes",
            IDLE_STEPS[(at + (dir < 0 ? IDLE_STEPS.length - 1 : 1)) % IDLE_STEPS.length]);
          this.readPrefs();
          return this.cancelIdle();
        },
        toggleClock12h: function () {
          writePref("alvidaa_clock_12h", !this.prefs.clock12h);
          this.readPrefs();
        },
        toggleSnow: function () {
          writePref("alvidaa_snow", !this.prefs.snow);
          this.readPrefs();
        },
        showSnow: function () {
          return Boolean(this.prefs && this.prefs.snow) && !this.reduceMotion();
        },
        wallpaperChoices: function () {
          var pack = root.AlvidaaNativeWallpapers;
          var stills = pack && Array.isArray(pack.order) && pack.order.length ?
            pack.order.concat(["minimal"]) : ["fjord", "minimal"];
          return this.videoSource() ? ["video"].concat(stills) : stills;
        },
        wallpaperLabel: function (id) {
          var key = id || (this.prefs && this.prefs.wallpaper) || "fjord";
          if (key === "video" && this.videoSource()) return "\u0421\u043d\u0456\u0436\u043d\u0438\u0439 \u043b\u0456\u0441";
          if (key === "minimal") return "\u0422\u0435\u043c\u043d\u0438\u0439 \u043c\u0456\u043d\u0456\u043c\u0430\u043b\u0456\u0437\u043c";
          var pack = root.AlvidaaNativeWallpapers;
          if (pack && pack.labels && pack.labels[key]) return pack.labels[key];
          if (key === "waves") return "\u041e\u0431\u0441\u0438\u0434\u0456\u0430\u043d\u043e\u0432\u0456 \u0445\u0432\u0438\u043b\u0456";
          return "\u041f\u0456\u0432\u043d\u0456\u0447\u043d\u0438\u0439 \u0444\u0456\u043e\u0440\u0434";
        },
        activeWallpaper: function () {
          var key = (this.prefs && this.prefs.wallpaper) || "fjord";
          if (key === "minimal") return "";
          var pack = root.AlvidaaNativeWallpapers;
          if (pack && pack.items && typeof pack.items === "object") {
            if (pack.items[key]) return pack.items[key];
            if (pack.default && pack.items[pack.default]) return pack.items[pack.default];
          }
          return root.AlvidaaNativeWallpaper || "";
        },
        // [custom] Optional looping video wallpaper. When the build (or preview)
        // sets AlvidaaNativeVideoWallpaper to a URL, it becomes the "video"
        // backdrop choice. videoSource() is that URL; videoWallpaper() is what
        // render() plays: the URL only while "video" is the chosen backdrop.
        // The default still wallpaper stays as its poster.
        videoSource: function () {
          var src = root.AlvidaaNativeVideoWallpaper;
          return typeof src === "string" && src ? src : "";
        },
        videoWallpaper: function () {
          return this.prefs && this.prefs.wallpaper === "video" ? this.videoSource() : "";
        },
        // [custom] A file:// video on the TV plays through the firmware's own
        // media player when the platform adapter offers playBackdrop, the way
        // the stock launcher plays its previews. (Whether Cobalt's <video>
        // can play a local file is untested.) The page keeps its still
        // backdrop until the player reports "playing", so a failed start
        // leaves the still wallpaper up. Other URLs keep the <video> path.
        nativeBackdrop: function () {
          var src = this.videoWallpaper();
          return Boolean(src && /^file:\/\//.test(src) && !this.reduceMotion() &&
            this._platform && typeof this._platform.playBackdrop === "function");
        },
        syncNativeVideo: function () {
          var url = this._running && this.nativeBackdrop() ? this.videoWallpaper() : "";
          if (this._nativeVideo && this._nativeVideo.url === url) return;
          if (this._nativeVideo) {
            this._nativeVideo.handle.stop();
            this._nativeVideo = null;
            this.nativeVideo = "";
          }
          if (!url) return;
          var vm = this, entry = { url: url, handle: null };
          this._nativeVideo = entry;
          entry.handle = this._platform.playBackdrop(url, function (state) {
            if (vm._nativeVideo !== entry) return;
            if (state === "error") {
              vm._nativeVideo = null;
              vm.nativeVideo = "";
              return;
            }
            vm.nativeVideo = state;
          });
        },
        // [custom] Honour Reduce Motion (ACCESS-04): the build may set a flag,
        // else fall back to the OS media query. When on, render() drops the
        // focus zoom and the band pan, and shows the still wallpaper, keeping
        // focus visible through the rim, brightness and shadow alone.
        // Cobalt has no prefers-reduced-motion: it parses an unknown feature
        // as a query that matches everything, so "reduce" alone would read as
        // on. Only an engine that tells reduce from no-preference counts.
        reduceMotion: function () {
          if (typeof root.AlvidaaReduceMotion === "boolean") return root.AlvidaaReduceMotion;
          try {
            if (!root.matchMedia) return false;
            return root.matchMedia("(prefers-reduced-motion: reduce)").matches &&
              !root.matchMedia("(prefers-reduced-motion: no-preference)").matches;
          } catch (_) { return false; }
        },
        cycleWallpaper: function (dir) {
          var choices = this.wallpaperChoices();
          var cur = (this.prefs && this.prefs.wallpaper) || choices[0];
          var at = choices.indexOf(cur);
          if (at < 0) at = 0;
          var next = choices[(at + (dir < 0 ? choices.length - 1 : 1)) % choices.length];
          writePref("alvidaa_wallpaper", next);
          this.readPrefs();
          this.syncNativeVideo();
        },
        clockParts: function () {
          var hrs = this.now.getHours();
          var mins = p2(this.now.getMinutes());
          if (this.prefs && this.prefs.clock12h) {
            return { h: String(hrs % 12 || 12), m: mins, ampm: hrs >= 12 ? "PM" : "AM" };
          }
          return { h: p2(hrs), m: mins, ampm: "" };
        },
        run: function (action) {
          var vm = this;
          try {
            var result = action();
            if (result && typeof result.then === "function") {
              result.catch(function (error) { vm.showToast("\u041d\u0435 \u0432\u0434\u0430\u043b\u043e\u0441\u044f: " + error.message); });
            }
          } catch (error) { this.showToast("\u041d\u0435 \u0432\u0434\u0430\u043b\u043e\u0441\u044f: " + error.message); }
        },
        // Empty-list copy for the dock, the overlay and the settings lists:
        // still loading, everything hidden by the user, or nothing reported.
        emptyState: function (kind) {
          var retrying = Boolean(this._lastData && this._lastData.retrying);
          if (kind === "inputs") {
            if (retrying) return { title: "\u0428\u0443\u043a\u0430\u0454\u043c\u043e \u0432\u0445\u043e\u0434\u0438\u2026", hint: "" };
            return { title: "\u0412\u0445\u043e\u0434\u0456\u0432 \u043d\u0435 \u0437\u043d\u0430\u0439\u0434\u0435\u043d\u043e", hint: "\u0422\u0435\u043b\u0435\u0432\u0456\u0437\u043e\u0440 \u043d\u0435 \u043f\u043e\u0432\u0456\u0434\u043e\u043c\u0438\u0432 \u0436\u043e\u0434\u043d\u043e\u0433\u043e \u0432\u0445\u043e\u0434\u0443" };
          }
          if (this.allApps().length) {
            return { title: "\u0423\u0441\u0456 \u0437\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043a\u0438 \u043f\u0440\u0438\u0445\u043e\u0432\u0430\u043d\u043e", hint: "\u041f\u043e\u043a\u0430\u0437\u0430\u0442\u0438 \u0457\u0445: \u0413\u043e\u043b\u043e\u0432\u043d\u0438\u0439 \u0435\u043a\u0440\u0430\u043d \u203a \u0417\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043a\u0438" };
          }
          if (retrying) return { title: "\u0417\u0430\u0432\u0430\u043d\u0442\u0430\u0436\u0443\u0454\u043c\u043e \u0437\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043a\u0438\u2026", hint: "" };
          return { title: "\u0417\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043a\u0456\u0432 \u043d\u0435 \u0437\u043d\u0430\u0439\u0434\u0435\u043d\u043e", hint: "\u0422\u0435\u043b\u0435\u0432\u0456\u0437\u043e\u0440 \u043d\u0435 \u043f\u043e\u0432\u0456\u0434\u043e\u043c\u0438\u0432 \u0436\u043e\u0434\u043d\u043e\u0433\u043e \u0437\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043a\u0443" };
        },
        openOverlay: function () {
          if (!this.apps.length) { this.showToast("\u0417\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043a\u0456\u0432 \u043d\u0435 \u0437\u043d\u0430\u0439\u0434\u0435\u043d\u043e"); return; }
          this.overlay = true;
          this.overlayIndex = 0;
        },
        closeOverlay: function () { this.overlay = false; },
        openLauncherSettings: function () {
          this.settings = true;
          this._nameFromHome = false;
          this.settingsPage = "root";
          this.settingsIndex = 0;
          this.nameDraft = "";
          this.nameIndex = 0;
          this.nameSourceId = null;
          this.nameMode = "input";
          this.nameReturnIndex = 0;
          this.groupIndex = 0;
        },
        closeSettings: function () {
          this.settings = false;
          this._nameFromHome = false;
          this.settingsPage = "root";
          this.settingsIndex = 0;
          this.nameDraft = "";
          this.nameIndex = 0;
          this.nameSourceId = null;
          this.nameMode = "input";
          this.nameReturnIndex = 0;
          this.groupIndex = 0;
        },
        savedGroups: function () {
          var raw = this.prefs && this.prefs.groups;
          if (!Array.isArray(raw)) return [];
          var out = [];
          for (var i = 0; i < raw.length; i++) {
            var entry = raw[i];
            if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
            var gname = text(entry.name);
            if (!gname) continue;
            var ids = Array.isArray(entry.apps) ? entry.apps : [];
            var clean = [];
            for (var j = 0; j < ids.length; j++) {
              if (ids[j] == null) continue;
              var id = String(ids[j]).trim();
              if (id && clean.indexOf(id) < 0) clean.push(id);
            }
            out.push({ name: gname, apps: clean });
          }
          return out;
        },
        allApps: function () {
          var raw = this._lastData && this._lastData.apps;
          return (raw || []).filter(function (app) {
            if (!app || app.appId == null || !text(app.appName)) return false;
            var aid = String(app.appId);
            return aid !== "vidaa-home" && aid !== "206";
          });
        },
        appVisible: function (app) {
          var only = this.prefs && this.prefs.onlyApps;
          var hidden = this.prefs && this.prefs.hiddenApps;
          if (Array.isArray(only) && only.length) return inAppList(only, app);
          if (Array.isArray(hidden) && hidden.length) return !inAppList(hidden, app);
          return true;
        },
        allInputs: function () {
          var raw = (this._lastData && this._lastData.sources) || this.sources;
          return this.sortInputs(raw);
        },
        inputVisible: function (input) {
          var hidden = this.prefs && this.prefs.hiddenInputs;
          if (Array.isArray(hidden) && hidden.length) return !inInputList(hidden, input);
          return true;
        },
        settingsRows: function () {
          var vm = this, rows = [];
          if (this.settingsPage === "name") return rows;
          if (this.settingsPage === "apps") {
            this.allApps().forEach(function (app) {
              var visible = vm.appVisible(app);
              rows.push({
                kind: "app", app: app,
                label: appLabel(app.appName),
                value: visible ? "\u043f\u043e\u043a\u0430\u0437\u0430\u043d\u043e" : "\u043f\u0440\u0438\u0445\u043e\u0432\u0430\u043d\u043e",
                speak: appLabel(app.appName) + ", " + (visible ? "shown" : "hidden")
              });
            });
            var appOrder = this.prefs && this.prefs.appOrder;
            if (Array.isArray(appOrder) && appOrder.length) {
              rows.push({
                kind: "reset-app-order", label: "\u0421\u043a\u0438\u043d\u0443\u0442\u0438 \u043f\u043e\u0440\u044f\u0434\u043e\u043a \u0437\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043a\u0456\u0432",
                sub: "\u043f\u043e\u0432\u0435\u0440\u043d\u0435\u0442\u044c\u0441\u044f " + (this.prefs.recentOrder ? "\u043f\u043e\u0440\u044f\u0434\u043e\u043a \u0437\u0430 \u043e\u0441\u0442\u0430\u043d\u043d\u0456\u043c \u0437\u0430\u043f\u0443\u0441\u043a\u043e\u043c" : "\u043f\u043e\u0440\u044f\u0434\u043e\u043a \u0442\u0435\u043b\u0435\u0432\u0456\u0437\u043e\u0440\u0430"),
                speak: "Reset app order"
              });
            }
            return rows;
          }
          if (this.settingsPage === "inputs") {
            var hasOrder = Array.isArray(this.prefs && this.prefs.inputOrder) &&
              this.prefs.inputOrder.length > 0;
            this.allInputs().forEach(function (input) {
              if (!input || input.sourceId == null) return;
              var visible = vm.inputVisible(input);
              var isBoot = vm.isBootInput(input);
              var custom = vm.prefs && vm.prefs.customNames &&
                text(vm.prefs.customNames[String(input.sourceId)]);
              rows.push({
                kind: "input", input: input,
                label: vm.sourceName(input),
                value: !visible ? "\u043f\u0440\u0438\u0445\u043e\u0432\u0430\u043d\u043e" : (custom ? "\u0441\u0432\u043e\u044f \u043d\u0430\u0437\u0432\u0430" : (isBoot ? "\u0441\u0442\u0430\u0440\u0442" : "")),
                sub: String(input.sourceId) +
                  (!visible && custom ? " \u00b7 \u0441\u0432\u043e\u044f \u043d\u0430\u0437\u0432\u0430" : "") +
                  (isBoot ? " \u00b7 \u043f\u0456\u0434 \u0447\u0430\u0441 \u0443\u0432\u0456\u043c\u043a\u043d\u0435\u043d\u043d\u044f" : ""),
                speak: vm.sourceName(input) +
                  (custom ? ", custom name" : "") +
                  (isBoot ? ", boot default" : "") +
                  (!visible ? ", hidden" : "")
              });
              if (custom) {
                rows.push({
                  kind: "reset-name", input: input,
                  label: "\u0421\u043a\u0438\u043d\u0443\u0442\u0438 \u043d\u0430\u0437\u0432\u0443", sub: "\u043f\u0440\u0438\u0431\u0438\u0440\u0430\u0454 \u0432\u0430\u0448\u0443 \u043d\u0430\u0437\u0432\u0443",
                  speak: "Reset name for " + vm.sourceName(input)
                });
              }
            });
            if (this.allInputs().length > 1) {
              rows.push({
                kind: "open-input-order",
                label: "\u0417\u043c\u0456\u043d\u0438\u0442\u0438 \u043f\u043e\u0440\u044f\u0434\u043e\u043a \u0432\u0445\u043e\u0434\u0456\u0432",
                sub: hasOrder ? "\u0434\u0456\u0454 \u0432\u0430\u0448 \u043f\u043e\u0440\u044f\u0434\u043e\u043a" : "\u043f\u043e\u0440\u044f\u0434\u043e\u043a \u0443 \u0440\u044f\u0434\u043a\u0443 \u0432\u0445\u043e\u0434\u0456\u0432",
                speak: "Reorder inputs"
              });
            }
            return rows;
          }
          if (this.settingsPage === "input-order") {
            this.allInputs().forEach(function (input, idx) {
              if (!input || input.sourceId == null) return;
              var visible = vm.inputVisible(input);
              var live = signalOf(input);
              rows.push({
                kind: "input-order-item", input: input,
                label: (idx + 1) + ". " + vm.sourceName(input),
                sub: String(input.sourceId) + (live ? " \u00b7 \u0454 \u0441\u0438\u0433\u043d\u0430\u043b" : ""),
                value: visible ? "\u2039  #" + (idx + 1) + "  \u203a" : "\u043f\u0440\u0438\u0445\u043e\u0432\u0430\u043d\u043e",
                speak: vm.sourceName(input) + ", position " + (idx + 1) +
                  (visible ? "" : ", hidden")
              });
            });
            var order = this.prefs && this.prefs.inputOrder;
            if (Array.isArray(order) && order.length) {
              rows.push({
                kind: "reset-input-order",
                label: "\u0421\u043a\u0438\u043d\u0443\u0442\u0438 \u043f\u043e\u0440\u044f\u0434\u043e\u043a",
                sub: "\u043f\u043e\u0432\u0435\u0440\u0442\u0430\u0454 \u043f\u043e\u0440\u044f\u0434\u043e\u043a \u0432\u0445\u043e\u0434\u0456\u0432 \u0442\u0435\u043b\u0435\u0432\u0456\u0437\u043e\u0440\u0430",
                speak: "Reset input order"
              });
            }
            return rows;
          }
          if (this.settingsPage === "groups") {
            var groups = this.savedGroups();
            rows.push({
              kind: "create-group", label: "\u0421\u0442\u0432\u043e\u0440\u0438\u0442\u0438 \u0433\u0440\u0443\u043f\u0443",
              sub: "\u0434\u043e " + GROUP_MAX + " \u0433\u0440\u0443\u043f \u00b7 \u043d\u0430\u0437\u0432\u0430 \u0434\u043e " + GROUP_NAME_MAX + " " + plural(GROUP_NAME_MAX, "\u0431\u0430\u0439\u0442\u0430", "\u0431\u0430\u0439\u0442\u0456\u0432", "\u0431\u0430\u0439\u0442\u0456\u0432"),
              speak: "Create group"
            });
            for (var gi = 0; gi < groups.length; gi++) {
              var g = groups[gi];
              var mc = g.apps.length;
              rows.push({
                kind: "group", groupIndex: gi,
                label: g.name,
                sub: "\u0441\u043f\u0456\u043b\u044c\u043d\u0438\u0439 \u0437\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043e\u043a \u0434\u0456\u0441\u0442\u0430\u0454\u0442\u044c\u0441\u044f \u0432\u0438\u0449\u0456\u0439 \u0433\u0440\u0443\u043f\u0456",
                value: mc + " " + plural(mc, "\u0437\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043e\u043a", "\u0437\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043a\u0438", "\u0437\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043a\u0456\u0432"),
                speak: g.name + ", " + mc + (mc === 1 ? " member" : " members")
              });
            }
            return rows;
          }
          if (this.settingsPage === "group") {
            var curGroups = this.savedGroups();
            var curGroup = curGroups[this.groupIndex];
            if (!curGroup) return rows;
            var curCount = curGroup.apps.length;
            rows.push({
              kind: "rename-group", label: "\u041f\u0435\u0440\u0435\u0439\u043c\u0435\u043d\u0443\u0432\u0430\u0442\u0438 \u0433\u0440\u0443\u043f\u0443",
              sub: "\u0437\u043c\u0456\u043d\u0438\u0442\u0438 \u043d\u0430\u0437\u0432\u0443 \u0433\u0440\u0443\u043f\u0438",
              speak: "Rename group"
            });
            rows.push({
              kind: "group-members", label: "\u0417\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043a\u0438 \u0432 \u0433\u0440\u0443\u043f\u0456",
              sub: "\u0434\u043e\u0434\u0430\u0442\u0438 \u0430\u0431\u043e \u043f\u0440\u0438\u0431\u0440\u0430\u0442\u0438 \u0437\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043a\u0438",
              value: String(curCount),
              speak: "Members, " + curCount
            });
            rows.push({
              kind: "delete-group", label: "\u0412\u0438\u0434\u0430\u043b\u0438\u0442\u0438 \u0433\u0440\u0443\u043f\u0443",
              sub: "\u0437\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043a\u0438 \u043d\u0435 \u0432\u0438\u0434\u0430\u043b\u044f\u044e\u0442\u044c\u0441\u044f \u0439 \u043d\u0435 \u043f\u0440\u0438\u0445\u043e\u0432\u0443\u044e\u0442\u044c\u0441\u044f",
              speak: "Delete group"
            });
            return rows;
          }
          if (this.settingsPage === "group-members") {
            var mGroups = this.savedGroups();
            var mGroup = mGroups[this.groupIndex];
            if (!mGroup) return rows;
            var seenIds = {};
            this.allApps().forEach(function (app) {
              var aid = String(app.appId);
              seenIds[aid] = true;
              var member = mGroup.apps.indexOf(aid) >= 0;
              var visible = vm.appVisible(app);
              rows.push({
                kind: "group-member", appId: aid,
                label: appLabel(app.appName),
                value: member ? "\u0443 \u0433\u0440\u0443\u043f\u0456" : "\u043d\u0435 \u0432 \u0433\u0440\u0443\u043f\u0456",
                sub: visible ? "OK: \u0434\u043e\u0434\u0430\u0442\u0438 \u0447\u0438 \u043f\u0440\u0438\u0431\u0440\u0430\u0442\u0438 \u00b7 \u0441\u043f\u0456\u043b\u044c\u043d\u0438\u0439 \u0437\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043e\u043a \u0434\u0456\u0441\u0442\u0430\u0454\u0442\u044c\u0441\u044f \u0432\u0438\u0449\u0456\u0439 \u0433\u0440\u0443\u043f\u0456"
                  : "\u043f\u0440\u0438\u0445\u043e\u0432\u0430\u043d\u0438\u0439 \u0437\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043e\u043a \u00b7 \u0433\u0440\u0443\u043f\u0430 \u043d\u0435 \u0432\u043f\u043b\u0438\u0432\u0430\u0454 \u043d\u0430 \u0432\u0438\u0434\u0438\u043c\u0456\u0441\u0442\u044c",
                speak: appLabel(app.appName) + ", " + (member ? "member" : "not a member")
              });
            });
            for (var mi = 0; mi < mGroup.apps.length; mi++) {
              var savedId = String(mGroup.apps[mi]);
              if (seenIds[savedId]) continue;
              seenIds[savedId] = true;
              rows.push({
                kind: "group-member", appId: savedId,
                label: savedId,
                value: "\u0443 \u0433\u0440\u0443\u043f\u0456",
                sub: "\u0437\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043e\u043a \u043d\u0435\u0434\u043e\u0441\u0442\u0443\u043f\u043d\u0438\u0439 \u00b7 OK \u043f\u0440\u0438\u0431\u0438\u0440\u0430\u0454 \u0439\u043e\u0433\u043e \u0437 \u0433\u0440\u0443\u043f\u0438",
                speak: savedId + ", member, unavailable app"
              });
            }
            return rows;
          }
          if (this.settingsPage === "delete-group") {
            rows.push({
              kind: "cancel-delete-group", label: "\u0421\u043a\u0430\u0441\u0443\u0432\u0430\u0442\u0438",
              sub: "\u0437\u0430\u043b\u0438\u0448\u0438\u0442\u0438 \u0433\u0440\u0443\u043f\u0443",
              speak: "Cancel"
            });
            rows.push({
              kind: "confirm-delete-group", label: "\u0412\u0438\u0434\u0430\u043b\u0438\u0442\u0438 \u0433\u0440\u0443\u043f\u0443",
              sub: "\u0432\u0438\u0434\u0430\u043b\u0438\u0442\u0438 \u043b\u0438\u0448\u0435 \u0433\u0440\u0443\u043f\u0443",
              speak: "Delete group"
            });
            return rows;
          }
          var total = this.allApps().length, customCount = 0;
          var allIn = this.allInputs();
          var hiddenInCount = Math.max(0, allIn.length - this.sources.length);
          var hasInputOrder = Array.isArray(this.prefs && this.prefs.inputOrder) &&
            this.prefs.inputOrder.length > 0;
          allIn.forEach(function (input) {
            if (vm.prefs && vm.prefs.customNames &&
                text(vm.prefs.customNames[String(input.sourceId)])) customCount++;
          });
          rows.push({
            kind: "autoswitch", label: "\u0410\u0432\u0442\u043e\u043f\u0435\u0440\u0435\u043c\u0438\u043a\u0430\u043d\u043d\u044f \u043f\u0456\u0434 \u0447\u0430\u0441 \u0443\u0432\u0456\u043c\u043a\u043d\u0435\u043d\u043d\u044f",
            sub: this.prefs.bootInput ? "\u0437\u0430\u043c\u0456\u0441\u0442\u044c \u043d\u044c\u043e\u0433\u043e \u0434\u0456\u0454 \u00ab\u0412\u0445\u0456\u0434 \u043f\u0456\u0434 \u0447\u0430\u0441 \u0443\u0432\u0456\u043c\u043a\u043d\u0435\u043d\u043d\u044f\u00bb" : "\u043e\u0434\u0440\u0430\u0437\u0443 \u0432\u043c\u0438\u043a\u0430\u0454 \u0454\u0434\u0438\u043d\u0438\u0439 \u0432\u0445\u0456\u0434 \u0456\u0437 \u0441\u0438\u0433\u043d\u0430\u043b\u043e\u043c",
            value: this.prefs.autoSwitch ? "\u0443\u0432\u0456\u043c\u043a." : "\u0432\u0438\u043c\u043a.",
            speak: "Auto-switch on boot, " + (this.prefs.autoSwitch ? "on" : "off")
          });
          rows.push({
            kind: "open-apps", label: "\u0417\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043a\u0438",
            sub: this.apps.length + " \u043f\u043e\u043a\u0430\u0437\u0430\u043d\u043e, " + (total - this.apps.length) + " \u043f\u0440\u0438\u0445\u043e\u0432\u0430\u043d\u043e"
          });
          rows.push({
            kind: "open-inputs", label: "\u0412\u0445\u043e\u0434\u0438",
            sub: (hiddenInCount ?
              (this.sources.length + " \u043f\u043e\u043a\u0430\u0437\u0430\u043d\u043e, " + hiddenInCount + " \u043f\u0440\u0438\u0445\u043e\u0432\u0430\u043d\u043e") :
              (allIn.length + " " + plural(allIn.length, "\u0432\u0445\u0456\u0434", "\u0432\u0445\u043e\u0434\u0438", "\u0432\u0445\u043e\u0434\u0456\u0432"))) +
              (customCount ? " \u00b7 " + customCount + " \u043f\u0435\u0440\u0435\u0439\u043c\u0435\u043d\u043e\u0432\u0430\u043d\u043e" : "") +
              (hasInputOrder ? " \u00b7 \u0441\u0432\u0456\u0439 \u043f\u043e\u0440\u044f\u0434\u043e\u043a" : "")
          });
          var only = this.prefs && this.prefs.onlyApps;
          if (Array.isArray(only) && only.length) {
            rows.push({
              kind: "only-list", label: "\u0414\u0456\u0454 \u0441\u043f\u0438\u0441\u043e\u043a \u00ab\u0422\u0456\u043b\u044c\u043a\u0438 \u0432\u0438\u0431\u0440\u0430\u043d\u0456\u00bb",
              sub: "\u0432\u0430\u0436\u043b\u0438\u0432\u0456\u0448\u0438\u0439 \u0437\u0430 \u043f\u0440\u0438\u0445\u043e\u0432\u0430\u043d\u0456 \u00b7 OK \u0432\u0438\u043c\u0438\u043a\u0430\u0454 \u0439\u043e\u0433\u043e",
              speak: "Only-list active, overrides hidden apps"
            });
          }
          rows.push({
            kind: "boot-input", label: "\u0412\u0445\u0456\u0434 \u043f\u0456\u0434 \u0447\u0430\u0441 \u0443\u0432\u0456\u043c\u043a\u043d\u0435\u043d\u043d\u044f",
            sub: "\u0432\u043c\u0438\u043a\u0430\u0454\u0442\u044c\u0441\u044f \u043f\u0456\u0441\u043b\u044f \u0443\u0432\u0456\u043c\u043a\u043d\u0435\u043d\u043d\u044f \u0447\u0438 \u043f\u0440\u043e\u0431\u0443\u0434\u0436\u0435\u043d\u043d\u044f (3 \u0441)",
            value: this.bootInputLabel(),
            speak: "Default boot input, " + this.bootInputLabel()
          });
          rows.push({
            kind: "idle", label: "\u0415\u043a\u0440\u0430\u043d \u043e\u0447\u0456\u043a\u0443\u0432\u0430\u043d\u043d\u044f",
            sub: "\u043f\u043b\u0430\u0432\u0430\u044e\u0447\u0438\u0439 \u0433\u043e\u0434\u0438\u043d\u043d\u0438\u043a, \u043a\u043e\u043b\u0438 \u0442\u0435\u043b\u0435\u0432\u0456\u0437\u043e\u0440 \u043f\u0440\u043e\u0441\u0442\u043e\u044e\u0454",
            value: this.prefs.idleMinutes > 0 ? this.prefs.idleMinutes + " \u0445\u0432" : "\u0432\u0438\u043c\u043a.",
            speak: "Idle screen, " +
              (this.prefs.idleMinutes > 0 ? this.prefs.idleMinutes + " minutes" : "off")
          });
          rows.push({
            kind: "clock12h", label: "\u0424\u043e\u0440\u043c\u0430\u0442 \u0447\u0430\u0441\u0443",
            sub: "12- \u0430\u0431\u043e 24-\u0433\u043e\u0434\u0438\u043d\u043d\u0438\u0439",
            value: this.prefs.clock12h ? "12 \u0433\u043e\u0434" : "24 \u0433\u043e\u0434",
            speak: "Clock format, " + (this.prefs.clock12h ? "12 hour" : "24 hour")
          });
          rows.push({
            kind: "wallpaper", label: "\u0424\u043e\u043d",
            sub: this.videoSource() ? "\u0432\u0456\u0434\u0435\u043e, \u043a\u0430\u0440\u0442\u0438\u043d\u0430 \u0437 \u0433\u0430\u043b\u0435\u0440\u0435\u0457 \u0430\u0431\u043e \u0442\u0435\u043c\u043d\u0438\u0439 \u0444\u043e\u043d" :
              "\u043a\u0430\u0440\u0442\u0438\u043d\u0430 \u0437 \u0433\u0430\u043b\u0435\u0440\u0435\u0457 \u0430\u0431\u043e \u043f\u0440\u043e\u0441\u0442\u043e \u0442\u0435\u043c\u043d\u0438\u0439 \u0444\u043e\u043d",
            value: this.wallpaperLabel(),
            speak: "Backdrop, " + this.wallpaperLabel()
          });
          rows.push({
            kind: "snow", label: "\u0421\u043d\u0456\u0433",
            sub: "\u043f\u0430\u0434\u0430\u0454 \u043f\u043e\u0432\u0435\u0440\u0445 \u0444\u043e\u043d\u0443",
            value: this.prefs.snow ? "\u0443\u0432\u0456\u043c\u043a." : "\u0432\u0438\u043c\u043a.",
            speak: "Snow, " + (this.prefs.snow ? "on" : "off")
          });
          var groupCount = this.savedGroups().length;
          rows.push({
            kind: "open-groups", label: "\u0413\u0440\u0443\u043f\u0438 \u0437\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043a\u0456\u0432",
            sub: "\u0441\u0442\u0432\u043e\u0440\u0435\u043d\u043d\u044f, \u043d\u0430\u0437\u0432\u0438 \u0442\u0430 \u0441\u043a\u043b\u0430\u0434 \u0433\u0440\u0443\u043f",
            value: String(groupCount),
            speak: "App groups, " + groupCount
          });
          rows.push({
            kind: "recent", label: "\u041f\u043e\u0440\u044f\u0434\u043e\u043a \u0437\u0430 \u043e\u0441\u0442\u0430\u043d\u043d\u0456\u043c \u0437\u0430\u043f\u0443\u0441\u043a\u043e\u043c",
            sub: "\u0441\u043e\u0440\u0442\u0443\u0454 \u0441\u043f\u0438\u0441\u043e\u043a \u0437\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043a\u0456\u0432 \u0437\u0430 \u0447\u0430\u0441\u043e\u043c \u0437\u0430\u043f\u0443\u0441\u043a\u0443",
            value: this.prefs.recentOrder ? "\u0443\u0432\u0456\u043c\u043a." : "\u0432\u0438\u043c\u043a.",
            speak: "Recently used order, " + (this.prefs.recentOrder ? "on" : "off")
          });
          return rows;
        },
        toggleAutoSwitch: function () {
          writePref("alvidaa_auto_switch", !this.prefs.autoSwitch);
          this.readPrefs();
        },
        recordLaunch: function (appId) {
          if (appId == null || !this.prefs.recentOrder) return;
          var recent = readPref("alvidaa_recent", {});
          if (!recent || typeof recent !== "object" || Array.isArray(recent)) recent = {};
          recent[String(appId)] = Date.now();
          var ids = Object.keys(recent);
          if (ids.length > RECENT_MAX) {
            ids.sort(function (a, b) { return recent[a] - recent[b]; });
            while (ids.length > RECENT_MAX) delete recent[ids.shift()];
          }
          writePref("alvidaa_recent", recent);
          this.prefs.recent = recent;
          this.apps = this.sortRecent(this.apps);
        },
        toggleRecentOrder: function () {
          writePref("alvidaa_recent_order", !this.prefs.recentOrder);
          this.readPrefs();
        },
        toggleAppVisible: function (app) {
          if (!app || app.appId == null) return;
          var only = this.prefs && this.prefs.onlyApps;
          if (Array.isArray(only) && only.length && !inAppList(only, app)) {
            this.showToast("\u0434\u0456\u0454 \u0441\u043f\u0438\u0441\u043e\u043a \u00ab\u0422\u0456\u043b\u044c\u043a\u0438 \u0432\u0438\u0431\u0440\u0430\u043d\u0456\u00bb, \u043f\u0440\u0438\u0445\u043e\u0432\u0430\u0442\u0438 \u043d\u0435 \u0432\u0438\u0439\u0434\u0435");
            return;
          }
          var hidden = Array.isArray(this.prefs.hiddenApps) ? this.prefs.hiddenApps.slice() : [];
          var id = String(app.appId).toLowerCase();
          var name = (app.appName || "").trim().toLowerCase();
          var keep = [];
          for (var i = 0; i < hidden.length; i++) {
            var entry = String(hidden[i]).trim().toLowerCase();
            if (entry === id || (name && entry === name)) continue;
            keep.push(hidden[i]);
          }
          if (this.appVisible(app)) keep.push(String(app.appId));
          writePref("alvidaa_hidden_apps", keep);
          this.readPrefs();
        },
        clearOnlyList: function () {
          writePref("alvidaa_only_apps", []);
          this.readPrefs();
        },
        toggleInputVisible: function (input) {
          if (!input || input.sourceId == null) return;
          var visible = this.inputVisible(input);
          if (visible && this.sources.length <= 1) {
            this.showToast("\u043c\u0430\u0454 \u043b\u0438\u0448\u0438\u0442\u0438\u0441\u044f \u0445\u043e\u0447\u0430 \u0431 \u043e\u0434\u0438\u043d \u0432\u0445\u0456\u0434");
            return;
          }
          var hidden = Array.isArray(this.prefs.hiddenInputs) ? this.prefs.hiddenInputs.slice() : [];
          var id = String(input.sourceId).trim().toLowerCase();
          var name = text(input.name).toLowerCase();
          var rename = text(input.rename).toLowerCase();
          var keep = [];
          for (var i = 0; i < hidden.length; i++) {
            var entry = String(hidden[i]).trim().toLowerCase();
            if (entry === id || (name && entry === name) || (rename && entry === rename)) continue;
            keep.push(hidden[i]);
          }
          if (visible) keep.push(String(input.sourceId));
          writePref("alvidaa_hidden_inputs", keep);
          this.readPrefs();
        },
        moveInput: function (input, dir) {
          if (!input || input.sourceId == null || !dir) return;
          var all = this.allInputs();
          var order = [];
          var at = -1;
          var targetId = String(input.sourceId);
          for (var i = 0; i < all.length; i++) {
            var sid = String(all[i].sourceId);
            order.push(sid);
            if (sid === targetId) at = i;
          }
          var next = at + (dir < 0 ? -1 : 1);
          if (at < 0 || next < 0 || next >= order.length) return;
          var tmp = order[at];
          order[at] = order[next];
          order[next] = tmp;
          writePref("alvidaa_input_order", order);
          this.readPrefs();
          if (this.settings && this.settingsPage === "input-order") {
            this.settingsIndex = next;
            this.clamp();
          }
        },
        resetInputOrder: function () {
          writePref("alvidaa_input_order", []);
          this.readPrefs();
          if (this.settings && this.settingsPage === "input-order") {
            this.settingsIndex = 0;
            this.clamp();
          }
        },
        openNameEditor: function (input) {
          if (!input || input.sourceId == null) return;
          this.nameMode = "input";
          this.nameReturnIndex = this.settingsIndex;
          this.settingsPage = "name";
          this.nameSourceId = input.sourceId;
          var custom = this.prefs && this.prefs.customNames;
          var seed = custom ? text(custom[String(input.sourceId)]) : "";
          this.nameDraft = seed || "";
          this.nameIndex = 0;
        },
        openCreateGroup: function () {
          var groups = this.savedGroups();
          if (groups.length >= GROUP_MAX) {
            this.showToast("\u0433\u0440\u0443\u043f \u0443\u0436\u0435 \u043c\u0430\u043a\u0441\u0438\u043c\u0443\u043c");
            return;
          }
          this.nameMode = "create-group";
          this.nameReturnIndex = this.settingsIndex;
          this.settingsPage = "name";
          this.nameSourceId = null;
          this.nameDraft = "";
          this.nameIndex = 0;
        },
        openRenameGroup: function () {
          var groups = this.savedGroups();
          var g = groups[this.groupIndex];
          if (!g) {
            this.settingsPage = "groups";
            this.settingsIndex = 0;
            this.clamp();
            return;
          }
          this.nameMode = "rename-group";
          this.nameReturnIndex = this.settingsIndex;
          this.settingsPage = "name";
          this.nameSourceId = null;
          this.nameDraft = g.name || "";
          this.nameIndex = 0;
        },
        closeNameEditor: function () {
          if (this._nameFromHome) { this._nameFromHome = false; this.closeSettings(); return; }
          var mode = this.nameMode || "input";
          var retIdx = this.nameReturnIndex || 0;
          this.settingsPage = mode === "create-group" ? "groups" :
            mode === "rename-group" ? "group" : "inputs";
          this.settingsIndex = retIdx;
          this.nameDraft = "";
          this.nameIndex = 0;
          this.nameSourceId = null;
          this.nameMode = "input";
          this.nameReturnIndex = 0;
          this.clamp();
        },
        commitNameDraft: function () {
          var mode = this.nameMode || "input";
          if (mode === "create-group" || mode === "rename-group") {
            var trimmedGroup = String(this.nameDraft || "").trim();
            if (!trimmedGroup || utf8Bytes(trimmedGroup) > GROUP_NAME_MAX) {
              this.showToast("\u0432\u0432\u0435\u0434\u0456\u0442\u044c \u043d\u0430\u0437\u0432\u0443 \u0433\u0440\u0443\u043f\u0438 (\u0432\u0456\u0434 1 \u0434\u043e " + GROUP_NAME_MAX + " " + plural(GROUP_NAME_MAX, "\u0431\u0430\u0439\u0442\u0430", "\u0431\u0430\u0439\u0442\u0456\u0432", "\u0431\u0430\u0439\u0442\u0456\u0432") + ")");
              return;
            }
            var groups = this.savedGroups();
            if (mode === "create-group") {
              if (groups.length >= GROUP_MAX) {
                this.showToast("\u0433\u0440\u0443\u043f \u0443\u0436\u0435 \u043c\u0430\u043a\u0441\u0438\u043c\u0443\u043c");
                return;
              }
              groups.push({ name: trimmedGroup, apps: [] });
              writePref("alvidaa_groups", groups);
              this.settingsPage = "groups";
              this.settingsIndex = this.nameReturnIndex || 0;
            } else {
              if (this.groupIndex < 0 || this.groupIndex >= groups.length) {
                this.settingsPage = "groups";
                this.settingsIndex = 0;
              } else {
                groups[this.groupIndex].name = trimmedGroup;
                writePref("alvidaa_groups", groups);
                this.settingsPage = "group";
                this.settingsIndex = this.nameReturnIndex || 0;
              }
            }
            this.nameDraft = "";
            this.nameIndex = 0;
            this.nameSourceId = null;
            this.nameMode = "input";
            this.nameReturnIndex = 0;
            this.readPrefs();
            return;
          }
          var sid = this.nameSourceId;
          if (sid == null) { this.closeNameEditor(); return; }
          var trimmed = String(this.nameDraft || "").trim();
          var names = readPref("alvidaa_custom_names", {});
          if (!names || typeof names !== "object" || Array.isArray(names)) names = {};
          if (trimmed) names[String(sid)] = trimmed;
          else delete names[String(sid)];
          writePref("alvidaa_custom_names", names);
          this.settingsPage = "inputs";
          this.nameDraft = "";
          this.nameIndex = 0;
          this.nameSourceId = null;
          this.nameMode = "input";
          this.nameReturnIndex = 0;
          this.readPrefs();
          if (this._nameFromHome) { this._nameFromHome = false; this.closeSettings(); }
        },
        toggleGroupMember: function (appId) {
          if (appId == null) return;
          var groups = this.savedGroups();
          var g = groups[this.groupIndex];
          if (!g) {
            this.settingsPage = "groups";
            this.settingsIndex = 0;
            this.clamp();
            return;
          }
          var id = String(appId);
          var at = g.apps.indexOf(id);
          if (at >= 0) {
            g.apps.splice(at, 1);
          } else {
            if (g.apps.length >= GROUP_MEMBERS_MAX) {
              this.showToast("\u0443 \u0433\u0440\u0443\u043f\u0456 \u0432\u0436\u0435 \u043c\u0430\u043a\u0441\u0438\u043c\u0443\u043c \u0437\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043a\u0456\u0432");
              return;
            }
            g.apps.push(id);
          }
          writePref("alvidaa_groups", groups);
          this.readPrefs();
        },
        confirmDeleteGroup: function () {
          var groups = this.savedGroups();
          if (this.groupIndex >= 0 && this.groupIndex < groups.length) {
            groups.splice(this.groupIndex, 1);
            writePref("alvidaa_groups", groups);
          }
          this.settingsPage = "groups";
          this.settingsIndex = this.groupIndex + 1;
          this.readPrefs();
        },
        resetName: function (input) {
          if (!input || input.sourceId == null) return;
          var names = readPref("alvidaa_custom_names", {});
          if (names && typeof names === "object" && !Array.isArray(names)) {
            delete names[String(input.sourceId)];
            writePref("alvidaa_custom_names", names);
          }
          this.readPrefs();
        },
        kbPress: function () {
          var cell = KB_CELLS[this.nameIndex];
          if (!cell) return;
          if (cell === "DONE") { this.commitNameDraft(); return; }
          if (cell === "BACKSPACE") { this.nameDraft = this.nameDraft.slice(0, -1); return; }
          if (cell === "CLEAR") { this.nameDraft = ""; return; }
          var ch = cell === "SPACE" ? " " : cell;
          if (this.nameMode === "create-group" || this.nameMode === "rename-group") {
            if (utf8Bytes(this.nameDraft + ch) > GROUP_NAME_MAX) {
              this.showToast("\u043c\u0430\u043a\u0441\u0438\u043c\u0443\u043c " + GROUP_NAME_MAX + " " + plural(GROUP_NAME_MAX, "\u0431\u0430\u0439\u0442", "\u0431\u0430\u0439\u0442\u0438", "\u0431\u0430\u0439\u0442\u0456\u0432"));
              return;
            }
          } else if (this.nameDraft.length >= NAME_MAX) {
            this.showToast("\u043c\u0430\u043a\u0441\u0438\u043c\u0443\u043c " + NAME_MAX + " " + plural(NAME_MAX, "\u0441\u0438\u043c\u0432\u043e\u043b", "\u0441\u0438\u043c\u0432\u043e\u043b\u0438", "\u0441\u0438\u043c\u0432\u043e\u043b\u0456\u0432"));
            return;
          }
          this.nameDraft += ch;
        },
        activateSettingsRow: function () {
          var row = this.settingsRows()[this.settingsIndex];
          if (!row) return;
          if (row.kind === "autoswitch") this.toggleAutoSwitch();
          else if (row.kind === "boot-input") this.cycleBootInput(1);
          else if (row.kind === "recent") this.toggleRecentOrder();
          else if (row.kind === "clock12h") this.toggleClock12h();
          else if (row.kind === "snow") this.toggleSnow();
          else if (row.kind === "wallpaper") this.cycleWallpaper(1);
          else if (row.kind === "idle") this.cycleIdle(1);
          else if (row.kind === "open-apps") { this.settingsPage = "apps"; this.settingsIndex = 0; this.clamp(); }
          else if (row.kind === "open-inputs") { this.settingsPage = "inputs"; this.settingsIndex = 0; this.clamp(); }
          else if (row.kind === "open-input-order") { this.settingsPage = "input-order"; this.settingsIndex = 0; this.clamp(); }
          else if (row.kind === "open-groups") { this.settingsPage = "groups"; this.settingsIndex = 0; this.clamp(); }
          else if (row.kind === "create-group") this.openCreateGroup();
          else if (row.kind === "group") { this.groupIndex = row.groupIndex; this.settingsPage = "group"; this.settingsIndex = 0; this.clamp(); }
          else if (row.kind === "rename-group") this.openRenameGroup();
          else if (row.kind === "group-members") { this.settingsPage = "group-members"; this.settingsIndex = 0; this.clamp(); }
          else if (row.kind === "group-member") this.toggleGroupMember(row.appId);
          else if (row.kind === "delete-group") { this.settingsPage = "delete-group"; this.settingsIndex = 0; this.clamp(); }
          else if (row.kind === "cancel-delete-group") { this.settingsPage = "group"; this.settingsIndex = 2; this.clamp(); }
          else if (row.kind === "confirm-delete-group") this.confirmDeleteGroup();
          else if (row.kind === "only-list") this.clearOnlyList();
          else if (row.kind === "app") this.toggleAppVisible(row.app);
          else if (row.kind === "input") this.openNameEditor(row.input);
          else if (row.kind === "reset-name") this.resetName(row.input);
          else if (row.kind === "reset-input-order") this.resetInputOrder();
          else if (row.kind === "reset-app-order") this.resetAppOrder();
        },
        nudgeSettingsRow: function (dir) {
          var row = this.settingsRows()[this.settingsIndex];
          if (!row) return;
          if (row.kind === "autoswitch") this.toggleAutoSwitch();
          else if (row.kind === "boot-input") this.cycleBootInput(dir);
          else if (row.kind === "recent") this.toggleRecentOrder();
          else if (row.kind === "clock12h") this.toggleClock12h();
          else if (row.kind === "snow") this.toggleSnow();
          else if (row.kind === "wallpaper") this.cycleWallpaper(dir);
          else if (row.kind === "input") this.toggleInputVisible(row.input);
          else if (row.kind === "input-order-item") this.moveInput(row.input, dir);
          else if (row.kind === "idle") this.cycleIdle(dir);
        },
        handleSettingsKey: function (code) {
          if (this.settingsPage === "name") {
            if (code === keys.BACK || code === keys.RETURN) { this.closeNameEditor(); return true; }
            if (code === keys.ENTER) { this.kbPress(); return true; }
            if (code === keys.LEFT) { this.nameIndex--; this.clamp(); return true; }
            if (code === keys.RIGHT) { this.nameIndex++; this.clamp(); return true; }
            if (code === keys.UP) { this.nameIndex -= KB_COLS; this.clamp(); return true; }
            if (code === keys.DOWN) { this.nameIndex += KB_COLS; this.clamp(); return true; }
            return false;
          }
          if (code === keys.BACK || code === keys.RETURN) {
            if (this.settingsPage === "input-order") {
              this.settingsPage = "inputs";
              this.settingsIndex = 0;
              this.clamp();
              return true;
            }
            if (this.settingsPage === "group-members" || this.settingsPage === "delete-group") {
              var backRow = this.settingsPage === "group-members" ? 1 : 2;
              this.settingsPage = "group";
              this.settingsIndex = backRow;
              this.clamp();
              return true;
            }
            if (this.settingsPage === "group") {
              this.settingsPage = "groups";
              this.settingsIndex = this.groupIndex + 1;
              this.clamp();
              return true;
            }
            if (this.settingsPage === "groups") {
              this.settingsPage = "root";
              var rootRows = this.settingsRows(), gRowIdx = 0;
              for (var rgi = 0; rgi < rootRows.length; rgi++) {
                if (rootRows[rgi].kind === "open-groups") { gRowIdx = rgi; break; }
              }
              this.settingsIndex = gRowIdx;
              this.clamp();
              return true;
            }
            if (this.settingsPage !== "root") {
              this.settingsPage = "root";
              this.clamp();
              return true;
            }
            this.closeSettings();
            return true;
          }
          if (code === keys.ENTER) { this.activateSettingsRow(); return true; }
          if (code === keys.UP) { this.settingsIndex--; this.clamp(); return true; }
          if (code === keys.DOWN) { this.settingsIndex++; this.clamp(); return true; }
          if (code === keys.LEFT) { this.nudgeSettingsRow(-1); return true; }
          if (code === keys.RIGHT) { this.nudgeSettingsRow(1); return true; }
          return false;
        },
        activate: function () {
          var vm = this;
          this.cancelIdle();
          if (this.zone === "dock") {
            var input = this.dockItems()[this.dock];
            if (!input) return;
            if (this.prefs) this.prefs.lastUsed = input.sourceId;
            writePref("alvidaa_last_used", input.sourceId);
            this.showToast("\u041f\u0435\u0440\u0435\u043c\u0438\u043a\u0430\u0454\u043c\u043e \u043d\u0430 " + this.sourceName(input) + "\u2026");
            this.run(function () { return vm._platform.changeSource(input.sourceId); });
            return;
          }
          if (this.zone === "system") {
            var sysItem = this.systemItems()[this.sys];
            if (!sysItem) return;
            if (sysItem.kind === "launcher") {
              this.openLauncherSettings();
            } else {
              this.showToast("\u0412\u0456\u0434\u043a\u0440\u0438\u0432\u0430\u0454\u043c\u043e \u043d\u0430\u043b\u0430\u0448\u0442\u0443\u0432\u0430\u043d\u043d\u044f \u0422\u0412\u2026");
              this.run(function () { return vm._platform.openSettings(); });
            }
            return;
          }
          var item = this.appItems()[this.app];
          if (!item) return;
          if (item.kind === "app") {
            this.showToast("\u0412\u0456\u0434\u043a\u0440\u0438\u0432\u0430\u0454\u043c\u043e " + (item.label || "\u0437\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043e\u043a") + "\u2026");
            this.recordLaunch(item.appId);
            this.run(function () { return vm._platform.launchApp(item.appId); });
          } else if (item.kind === "apps") {
            this.openOverlay();
          }
        },
        launchFocused: function () {
          var vm = this, app = this.overlayList()[this.overlayIndex];
          if (!app) return;
          this.cancelIdle();
          this.showToast("\u0412\u0456\u0434\u043a\u0440\u0438\u0432\u0430\u0454\u043c\u043e " + (appLabel(app.appName) || "\u0437\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043e\u043a") + "\u2026");
          this.recordLaunch(app.appId);
          this.run(function () { return vm._platform.launchApp(app.appId); });
          this.closeOverlay();
        },
        announce: function () {
          if (!sdk.tts || !sdk.tts.isEnable() || !sdk.router.isCurrentPathEqualTo("/Launcher")) return;
          var label;
          if (this.settings) {
            if (this.settingsPage === "name") {
              label = KB_CELLS[this.nameIndex];
            } else {
              var row = this.settingsRows()[this.settingsIndex];
              label = row && (row.speak || row.label);
            }
          } else if (this.appMenu) {
            var menuChoice = this.appMenuChoices()[this.appMenuIndex];
            label = menuChoice && menuChoice.speak;
          } else if (this.overlay) {
            var app = this.overlayList()[this.overlayIndex];
            label = app && appLabel(app.appName);
          } else if (this.zone === "dock") {
            var input = this.dockItems()[this.dock];
            label = input && this.sourceName(input);
          } else if (this.zone === "system") {
            var sysItem = this.systemItems()[this.sys];
            label = sysItem && sysItem.label;
          } else {
            var item = this.appItems()[this.app];
            label = item && item.label;
          }
          if (label) sdk.tts.speak(label);
        },
        handleKey: function (code) {
          if (this.idle) {
            this.cancelIdle();
            return true;
          }
          this.armIdle();
          if (this.settings) {
            var handled = this.handleSettingsKey(code);
            if (handled && this.autoSwitchAt) this.cancelAutoSwitch();
            return handled;
          }
          if (this.appMenu) {
            if (code === keys.BACK || code === keys.RETURN) { this.appMenu = null; return true; }
            if (code === keys.ENTER) { this.chooseAppMenu(); return true; }
            if (code === keys.UP || code === keys.LEFT) {
              this.appMenuIndex = Math.max(0, this.appMenuIndex - 1);
              return true;
            }
            if (code === keys.DOWN || code === keys.RIGHT) {
              this.appMenuIndex = Math.min(this.appMenuChoices().length - 1, this.appMenuIndex + 1);
              return true;
            }
            return false;
          }
          if (this.moving) {
            if (code === keys.BACK || code === keys.RETURN) { this.endMove(false); return true; }
            if (code === keys.ENTER) { this.endMove(true); return true; }
            if (code === keys.LEFT) { this.moveItem(-1); return true; }
            if (code === keys.RIGHT) { this.moveItem(1); return true; }
            return code === keys.UP || code === keys.DOWN;
          }
          if (this.overlay) {
            if (code === keys.BACK || code === keys.RETURN) { this.closeOverlay(); return true; }
            if (code === keys.ENTER) { this.launchFocused(); return true; }
            var spans = this.overlaySpans();
            if (spans) {
              // Grouped navigation (issue #57): Left/Right step within a group
              // and stop at its ends; Up/Down step row-by-row inside multi-row
              // groups and smoothly cross into adjacent groups at the edges.
              var group = 0, offset = 0;
              for (var s = 0; s < spans.length; s++) {
                if (this.overlayIndex < spans[s].start + spans[s].count) {
                  group = s;
                  offset = this.overlayIndex - spans[s].start;
                  break;
                }
              }
              if (code === keys.LEFT) { if (offset > 0) this.overlayIndex--; }
              else if (code === keys.RIGHT) { if (offset < spans[group].count - 1) this.overlayIndex++; }
              else if (code === keys.UP) {
                if (offset >= OVERLAY_COLS) {
                  this.overlayIndex -= OVERLAY_COLS;
                } else if (group > 0) {
                  var up = spans[group - 1];
                  var lastRowStart = Math.floor((up.count - 1) / OVERLAY_COLS) * OVERLAY_COLS;
                  var upCol = offset % OVERLAY_COLS;
                  this.overlayIndex = up.start + Math.min(lastRowStart + upCol, up.count - 1);
                }
              }
              else if (code === keys.DOWN) {
                var groupRows = Math.ceil(spans[group].count / OVERLAY_COLS);
                var curRow = Math.floor(offset / OVERLAY_COLS);
                if (curRow < groupRows - 1) {
                  this.overlayIndex = spans[group].start +
                    Math.min(offset + OVERLAY_COLS, spans[group].count - 1);
                } else if (group < spans.length - 1) {
                  var down = spans[group + 1];
                  var downCol = offset % OVERLAY_COLS;
                  this.overlayIndex = down.start + Math.min(downCol, down.count - 1);
                }
              }
              else return false;
              this.clamp();
              return true;
            }
            if (code === keys.LEFT) this.overlayIndex--;
            else if (code === keys.RIGHT) this.overlayIndex++;
            else if (code === keys.UP) this.overlayIndex -= OVERLAY_COLS;
            else if (code === keys.DOWN) this.overlayIndex += OVERLAY_COLS;
            else return false;
            this.clamp();
            return true;
          }
          var isNum = Object.prototype.hasOwnProperty.call(numKeys, code);
          var isNav = (code === keys.ENTER || code === keys.DOWN || code === keys.UP ||
            code === keys.LEFT || code === keys.RIGHT || code === keys.BACK || code === keys.RETURN);
          if (this.autoSwitchAt && (isNum || isNav)) {
            this.cancelAutoSwitch();
            return true;
          }
          if (Object.prototype.hasOwnProperty.call(numKeys, code)) {
            var digit = numKeys[code];
            if (this.zone === "dock") {
              var dock = this.dockItems();
              if (digit === 0) {
                if (dock.length > 0) {
                  this.dock = 0;
                  this.clamp();
                  this.syncArt();
                  return true;
                }
                return false;
              }
              var idx = digit - 1;
              if (idx < dock.length) {
                this.dock = idx;
                this.clamp();
                this.syncArt();
                this.activate();
                return true;
              }
              return false;
            }
          }
          // [custom] Three stacked bands: apps (top) → inputs → system (bottom).
          // Down steps one band down, Up and Back step one band up.
          if (code === keys.BACK || code === keys.RETURN) {
            if (this.zone === "system") { this.zone = "dock"; this.syncArt(); return true; }
            if (this.zone === "dock") { this.zone = "apps"; this.syncTint(); return true; }
            return false;
          }
          if (code === keys.ENTER) { this.activate(); return true; }
          if (code === keys.DOWN) {
            if (this.zone === "apps") { this.zone = "dock"; this.syncArt(); return true; }
            if (this.zone === "dock") { this.zone = "system"; this.syncTint(); return true; }
            return false;
          }
          if (code === keys.UP) {
            if (this.zone === "system") { this.zone = "dock"; this.syncArt(); return true; }
            if (this.zone === "dock") { this.zone = "apps"; this.syncTint(); return true; }
            return false;
          }
          if (code === keys.LEFT) {
            if (this.zone === "dock") this.dock--;
            else if (this.zone === "system") this.sys--;
            else this.app--;
          } else if (code === keys.RIGHT) {
            if (this.zone === "dock") this.dock++;
            else if (this.zone === "system") this.sys++;
            else this.app++;
          } else return false;
          this.clamp();
          if (this.zone === "dock") this.syncArt();
          else this.syncTint();
          return true;
        }
      },
      render: function (h) {
        var vm = this;
        var scale = (this.width || 1920) / 1920;
        var reduceMotion = this.reduceMotion();
        function snowRunning() { return Boolean(vm._running); }
        var snowEls = vm._snowEls || (vm._snowEls = []);
        var days = ["\u041d\u0435\u0434\u0456\u043b\u044f", "\u041f\u043e\u043d\u0435\u0434\u0456\u043b\u043e\u043a", "\u0412\u0456\u0432\u0442\u043e\u0440\u043e\u043a", "\u0421\u0435\u0440\u0435\u0434\u0430", "\u0427\u0435\u0442\u0432\u0435\u0440", "\u041f\u2019\u044f\u0442\u043d\u0438\u0446\u044f", "\u0421\u0443\u0431\u043e\u0442\u0430"];
        // Month names in the genitive case, the form that follows a day number.
        var months = ["\u0421\u0456\u0447\u043d\u044f", "\u041b\u044e\u0442\u043e\u0433\u043e", "\u0411\u0435\u0440\u0435\u0437\u043d\u044f", "\u041a\u0432\u0456\u0442\u043d\u044f", "\u0422\u0440\u0430\u0432\u043d\u044f", "\u0427\u0435\u0440\u0432\u043d\u044f", "\u041b\u0438\u043f\u043d\u044f",
          "\u0421\u0435\u0440\u043f\u043d\u044f", "\u0412\u0435\u0440\u0435\u0441\u043d\u044f", "\u0416\u043e\u0432\u0442\u043d\u044f", "\u041b\u0438\u0441\u0442\u043e\u043f\u0430\u0434\u0430", "\u0413\u0440\u0443\u0434\u043d\u044f"];
        var dateText = days[this.now.getDay()] + " \u00b7 " + this.now.getDate() + " " + months[this.now.getMonth()];
        var clock = this.clockParts();

        function s(n) { return n * scale + "px"; }
        function box(x, y, w, height, more) {
          var style = { position: "absolute", left: x * scale + "px", top: y * scale + "px" };
          if (w != null) style.width = w * scale + "px";
          if (height != null) style.height = height * scale + "px";
          Object.keys(more || {}).forEach(function (key) {
            style[key] = typeof more[key] === "number" ? more[key] * scale + "px" : more[key];
          });
          return style;
        }
        function label(x, y, size, value, color, weight, more) {
          var opts = {
            fontSize: size, lineHeight: size + 4, color: color, fontWeight: String(weight || 500)
          };
          if (more) {
            Object.keys(more).forEach(function (k) { opts[k] = more[k]; });
          }
          return h("div", { style: box(x, y, null, null, opts) }, [value]);
        }
        // Subtle 1px specular glass edge along the top of elevated cards & panels.
        function specularEdge(w, inset, alpha) {
          var padX = inset != null ? inset : 28;
          var a = alpha != null ? alpha : 0.48;
          return h("div", { style: box(padX, 0, w - padX * 2, 1, {
            pointerEvents: "none",
            backgroundImage: "linear-gradient(90deg, rgba(255,255,255,0), rgba(255,255,255," + a + "), rgba(255,255,255,0))"
          }) });
        }
        // Subtle vertical scrollbar track + thumb when a modal list overflows.
        function scrollIndicator(x, y, height, firstIdx, visibleCount, totalCount) {
          if (totalCount <= visibleCount || visibleCount <= 0) return null;
          var ratio = Math.max(0.14, visibleCount / totalCount);
          var thumbH = Math.max(36, Math.round(height * ratio));
          var maxTop = height - thumbH;
          var progress = Math.min(1, Math.max(0, firstIdx / Math.max(1, totalCount - visibleCount)));
          var thumbY = Math.round(maxTop * progress);
          return h("div", { style: box(x, y, 4, height, {
            borderRadius: 2, backgroundColor: "rgba(255,255,255,0.06)", pointerEvents: "none"
          }) }, [
            h("div", { style: box(0, thumbY, 4, thumbH, {
              borderRadius: 2, backgroundColor: "rgba(255,255,255,0.28)"
            }) })
          ]);
        }

        // ---- the idle layer (issue #58) -------------------------------------
        // Subtle deterministic OLED pixel-shift per minute protects static panels
        // while keeping the layout serene: wallpaper, clock, date — nothing else.
        if (this.idle) {
          var idleWallpaper = this.activeWallpaper();
          var idleVideo = this.nativeBackdrop() ? "" : this.videoWallpaper();
          var idleNative = this.nativeVideo === "playing";
          var driftTick = this.now.getHours() * 60 + this.now.getMinutes();
          var driftX = Math.round(Math.sin(driftTick * 0.47) * 44);
          var driftY = Math.round(Math.cos(driftTick * 0.31) * 24);
          var idleClockNodes = [
            h("span", { style: { color: "rgba(255,255,255,0.92)" } }, [clock.h]),
            h("span", { style: { color: "rgba(255,255,255,0.28)" } }, [":"]),
            h("span", { style: { color: "rgba(255,255,255,0.82)" } }, [clock.m])
          ];
          if (clock.ampm) {
            idleClockNodes.push(h("span", { style: {
              fontSize: s(52), fontWeight: "400", letterSpacing: s(2),
              color: "rgba(255,255,255,0.42)", marginLeft: s(16)
            } }, [clock.ampm]));
          }
          return h("div", {
            attrs: { id: "alvidaa-native", "data-idle-screen": "true",
              "aria-label": "Idle screen" },
            style: {
              position: "absolute", left: "0", top: "0", width: "100%",
              height: "100%", overflow: "hidden",
              backgroundColor: idleNative ? "transparent" : "#07080c",
              color: "#f8fafc", opacity: this.idleFade,
              transition: "opacity 500ms ease-out",
              fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
            }
          }, [
            (idleVideo && !reduceMotion) ? h("video", {
              attrs: {
                src: idleVideo, autoplay: "autoplay", loop: "loop", muted: "muted",
                playsinline: "playsinline", poster: idleWallpaper || "",
                "data-wallpaper-video": "true", "aria-hidden": "true"
              },
              domProps: { muted: true, playsInline: true },
              hook: { insert: function (vnode) { autoplayVideo(vnode.elm); } },
              on: { loadeddata: function (e) { autoplayVideo(e.currentTarget); },
                canplay: function (e) { autoplayVideo(e.currentTarget); } },
              style: {
                position: "absolute", left: "0", top: "0", width: "100%", height: "100%",
                objectFit: "cover", pointerEvents: "none"
              }
            }) : (idleWallpaper && !idleNative) ? h("div", { style: {
              position: "absolute", left: "0", top: "0", width: "100%", height: "100%",
              backgroundImage: "url(" + JSON.stringify(idleWallpaper) + ")",
              backgroundSize: "cover", backgroundPosition: "center"
            } }) : h("div", { style: {
              position: "absolute", left: "0", top: "0", width: "100%", height: "100%",
              pointerEvents: "none",
              backgroundImage: "linear-gradient(180deg, rgba(56,189,248,0.06), rgba(99,102,241,0.02) 40%, rgba(7,8,12,0) 70%)"
            } }),
            h("div", { style: {
              position: "absolute", left: "0", top: "0", width: "100%", height: "100%",
              pointerEvents: "none", backgroundColor: "rgba(6,8,12,0.58)"
            } })
          ].concat(this.showSnow() ? snowNodes(h, scale, snowRunning, snowEls) : []).concat([
            h("div", { style: box(driftX, 376 + driftY, 1920, null, {
              textAlign: "center", fontSize: 220, lineHeight: 228,
              fontWeight: "300", letterSpacing: s(-4)
            }) }, idleClockNodes),
            h("div", { style: box(driftX, 646 + driftY, 1920, null, {
              textAlign: "center", fontSize: 28, lineHeight: 36,
              color: "rgba(148,163,184,0.75)", fontWeight: "600", letterSpacing: s(3)
            }) }, [dateText])
          ]));
        }

        // Scaled div-shape fallback when raster PNGs are not baked into the build.
        // Every coordinate and stroke multiplies by `scale` so 720p/1280px previews
        // stay aligned with the 1080p layout.
        function deviceShapes(icon, focused, size) {
          var ink = focused ? "rgba(255,255,255,0.92)" : "rgba(148,163,184,0.75)";
          var sw = Math.max(1, Math.round(3 * scale * 10) / 10);
          var out = [];
          function rect(x, y, rw, rh, more) {
            var r = more && more.r != null ? more.r : 3;
            var style = {
              position: "absolute", left: s(x), top: s(y),
              width: s(rw), height: s(rh), border: sw + "px solid " + ink,
              borderRadius: typeof r === "number" ? s(r) : r, boxSizing: "border-box"
            };
            if (more && more.fill) { style.border = "none"; style.backgroundColor = ink; }
            return style;
          }
          function bar(x, y, rw, rh) {
            return {
              position: "absolute", left: s(x), top: s(y),
              width: s(rw), height: s(rh), backgroundColor: ink, borderRadius: s(2)
            };
          }
          var cx = size / 2;
          if (icon === "gamepad-2") {
            out.push({
              position: "absolute", left: s(cx - 21), top: s(16),
              width: s(42), height: s(22), border: sw + "px solid " + ink,
              borderRadius: s(11), boxSizing: "border-box"
            });
            out.push(bar(cx - 13, 25, 8, 2));
            out.push(bar(cx - 10, 22, 2, 8));
            out.push({
              position: "absolute", left: s(cx + 8), top: s(24),
              width: s(5), height: s(5), borderRadius: "50%", backgroundColor: ink
            });
            out.push({
              position: "absolute", left: s(cx + 14), top: s(28),
              width: s(5), height: s(5), borderRadius: "50%", backgroundColor: ink
            });
          } else if (icon === "cast") {
            out.push(rect(cx - 20, 14, 40, 27, { r: 4 }));
            out.push({
              position: "absolute", left: s(cx - 20), top: s(30),
              width: s(9), height: s(9), backgroundColor: ink, borderRadius: s(2)
            });
          } else if (icon === "tv") {
            out.push(rect(cx - 20, 14, 40, 26, { r: 4 }));
            out.push(bar(cx - 2, 40, 4, 7));
            out.push(bar(cx - 11, 47, 22, 3));
          } else if (icon === "monitor") {
            out.push(rect(cx - 20, 13, 40, 24, { r: 3 }));
            out.push(bar(cx - 2, 37, 4, 8));
            out.push(bar(cx - 12, 45, 24, 3));
          } else if (icon === "disc") {
            out.push({
              position: "absolute", left: s(cx - 17), top: s(11),
              width: s(34), height: s(34), border: sw + "px solid " + ink,
              borderRadius: "50%", boxSizing: "border-box"
            });
            out.push({
              position: "absolute", left: s(cx - 5), top: s(23),
              width: s(10), height: s(10), border: sw + "px solid " + ink,
              borderRadius: "50%", boxSizing: "border-box"
            });
          } else if (icon === "usb") {
            out.push(rect(cx - 8, 20, 16, 24, { r: 3 }));
            out.push({
              position: "absolute", left: s(cx - 4), top: s(13),
              width: s(8), height: s(7), backgroundColor: ink, borderRadius: s(2)
            });
            out.push(bar(cx - 4, 29, 8, 2));
          } else if (icon === "cpu") {
            out.push(rect(cx - 15, 15, 30, 26, { r: 3 }));
            out.push(rect(cx - 7, 23, 14, 10, { r: 2 }));
          } else {
            out.push(rect(cx - 15, 16, 30, 24, { r: 4 }));
            out.push(bar(cx - 15, 26, 30, 2));
          }
          return out.map(function (style) { return h("div", { style: style }); });
        }

        // Brand monogram badge shared by the Apps overlay and View 2 favorites
        // when no allowlisted icon file is present.
        function brandBadge(appName, x, y, size, radius) {
          var badge = brand(appName);
          return h("div", { style: box(x, y, size, size, {
            borderRadius: radius, backgroundColor: badge, overflow: "hidden",
            backgroundImage: "linear-gradient(160deg, rgba(255,255,255,0.22), rgba(255,255,255,0) 56%, rgba(0,0,0,0.20))",
            border: "1px solid rgba(255,255,255,0.18)",
            boxShadow: "0 10px 24px rgba(0,0,0,0.44)"
          }) }, [
            h("div", { style: box(0, 0, size, 2, { backgroundColor: "rgba(255,255,255,0.36)" }) }),
            h("div", { style: box(0, 0, size, size, {
              fontSize: Math.round(size * 0.46), lineHeight: size, textAlign: "center",
              fontWeight: "700", color: "#ffffff"
            }) }, [String(appName || "?").charAt(0).toUpperCase()])
          ]);
        }

        // Shared sculptural dark-glass card styling for View 1 & View 2.
        // [custom] Shared translucent-glass material (Liquid-Glass pass #1):
        // top-lit sheen into a soft bottom darken so the slab reads as curved
        // glass, a bright rim, an inset highlight line, and an elevation that
        // lifts with a bright outer bloom on focus (pass #2). It is baked, not a
        // backdrop blur, so it survives the TV engine; the preview shows it full.
        function glassSurface(focused, radius) {
          return {
            borderRadius: radius != null ? radius : 32,
            backgroundColor: focused ? "rgba(40,52,72,0.94)" : "rgba(16,21,32,0.72)",
            backgroundImage: focused ?
              "linear-gradient(180deg, rgba(255,255,255,0.28), rgba(255,255,255,0.08) 42%, rgba(0,0,0,0.10))" :
              "linear-gradient(180deg, rgba(255,255,255,0.08), rgba(255,255,255,0.015) 46%, rgba(0,0,0,0.06))",
            border: "1px solid " + (focused ? "rgba(255,255,255,0.55)" : "rgba(255,255,255,0.10)"),
            boxShadow: focused ?
              "0 34px 70px rgba(0,0,0,0.66), 0 0 0 1px rgba(255,255,255,0.12), inset 0 1px 0 rgba(255,255,255,0.45)" :
              "0 12px 26px rgba(0,0,0,0.36), inset 0 1px 0 rgba(255,255,255,0.12)",
            transition: reduceMotion ? "none" :
              "transform 180ms cubic-bezier(0.22,1,0.36,1), border-color 180ms ease-out, background-color 180ms ease-out, box-shadow 180ms ease-out",
            transform: (focused && !reduceMotion) ? "scale(1.06)" : "scale(1)"
          };
        }
        // A square glass tile for rows whose art is not a full icon (inputs,
        // settings doors). The row's wrapper does the focus scale.
        function glassTile(x, y, focused, children, attrs) {
          var glass = glassSurface(focused, ROW.radius);
          glass.overflow = "hidden";
          glass.transform = "none";
          return h("div", { attrs: attrs, style: box(x, y, ROW_TILE, ROW_TILE, glass) }, children);
        }
        // One clean-home style row: square tiles on a track that slides with
        // translateX, a name under each tile, tiles outside the visible
        // window dimmed, and one focus ring that slides along the track.
        // `y` is the top of the tiles. tile(i, focused) returns
        // { key, attrs, visual, label, onClick }.
        function slidingRow(name, y, count, focusIdx, focusOn, startIdx, lifted, tile) {
          var g = ROW;
          var T = g.tile, G = g.gap, P = g.tile + g.gap;
          var track = [];
          for (var ti = 0; ti < count; ti++) {
            var tFocused = focusOn && focusIdx === ti;
            var t = tile(ti, tFocused);
            var inView = ti >= startIdx && ti < startIdx + g.visible;
            track.push(h("div", {
              key: t.key,
              attrs: t.attrs,
              style: box(ti * P, 0, T, T + 56, {
                opacity: inView ? "1" : "0.35",
                transform: tFocused && lifted ? "translateY(" + s(-14) + ")" : "none",
                transition: reduceMotion ? "none" : "opacity 220ms ease-out, transform 180ms ease-out"
              }),
              on: { click: t.onClick }
            }, [
              h("div", { style: box(0, 0, T, T, {
                transform: tFocused ? "scale(1.09)" : "scale(1)",
                transformOrigin: "50% 50%",
                transition: reduceMotion ? "none" : "transform 180ms ease-out"
              }) }, [t.visual]),
              h("div", { style: box(-G / 2, T + 18, P, 34, {
                fontSize: 24, lineHeight: 34, textAlign: "center",
                fontWeight: tFocused ? "600" : "500",
                whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                color: tFocused ? "#ffffff" : "#b4c1d8",
                textShadow: "0 1px 10px rgba(0,0,0,0.55)"
              }) }, [t.label])
            ]));
          }
          if (count) {
            track.push(h("div", {
              key: name + "-ring",
              attrs: { "aria-hidden": "true", "data-row-ring": name },
              // A spread shadow, not a border: Cobalt ignores border-box,
              // which pushed a bordered ring 6px right and down.
              style: box(-13, -13, T + 26, T + 26, {
                borderRadius: g.radius + 11, pointerEvents: "none",
                boxShadow: "0 0 0 " + s(3) + " " + (lifted ? "#38bdf8" : "rgba(255,255,255,0.92)") +
                  ", 0 0 " + s(24) + " rgba(255,255,255,0.28)",
                visibility: focusOn ? "visible" : "hidden",
                transform: "translate(" + s(focusIdx * P) + ", " + s(lifted ? -14 : 0) + ")",
                transition: reduceMotion ? "none" : "transform 220ms cubic-bezier(0.2,0.7,0.2,1)"
              })
            }));
          }
          return h("div", { key: name + "-clip", style: box(0, y - 44, 1920, 330, { overflow: "hidden" }) }, [
            h("div", {
              key: name + "-track",
              style: box(112, 44, Math.max(1, count) * P, T + 56, {
                transform: "translateX(" + s(-startIdx * P) + ")",
                transition: reduceMotion ? "none" : "transform 220ms cubic-bezier(0.2,0.7,0.2,1)"
              })
            }, track)
          ]);
        }
        // [custom] A small faux-glass capsule (pass #3) for the between-band
        // navigation cues: pill radius, translucent fill, inset highlight + lift.
        // Cue arrows are two borders of a rotated square: the TV font has no
        // up/down arrow glyphs and painted them as empty boxes.
        function chevron(dir) {
          var down = dir === "down";
          return h("span", { attrs: { "aria-hidden": "true" }, style: {
            display: "inline-block", width: s(9), height: s(9),
            marginLeft: down ? s(12) : "0", marginRight: down ? "0" : s(12),
            borderRight: s(2.5) + " solid rgba(226,232,240,0.9)",
            borderBottom: s(2.5) + " solid rgba(226,232,240,0.9)",
            transform: "rotate(" + (down ? 45 : -135) + "deg)",
            position: "relative", top: down ? s(-4) : s(1)
          } });
        }
        function cueCapsule(children) {
          return h("div", { style: {
            display: "inline-block", padding: s(9) + " " + s(24),
            borderRadius: s(24),
            backgroundColor: "rgba(18,24,36,0.55)",
            border: "1px solid rgba(255,255,255,0.14)",
            boxShadow: "inset 0 1px 0 rgba(255,255,255,0.16), 0 8px 22px rgba(0,0,0,0.34)",
            fontSize: s(20), lineHeight: s(24), fontWeight: "600",
            letterSpacing: s(1.3), color: "rgba(226,232,240,0.9)"
          } }, children);
        }

        function overlayCell(app, selected, index, x, y, cellW) {
          var icon = vm.appIcon(app);
          var tileH = OVERLAY_CELL - 24;
          var cell = [];
          if (selected) {
            cell.push(specularEdge(cellW, 22, 0.56));
            cell.push(h("div", { style: box(0, 0, cellW, tileH, {
              pointerEvents: "none",
              backgroundImage: "radial-gradient(circle at 50% 38%, " +
                brandGlow(app.appName, 0.24) + ", rgba(255,255,255,0.05) 42%, rgba(0,0,0,0) 76%)"
            }) }));
          }
          var iconX = (cellW - ICON) / 2;
          if (icon) {
            cell.push(h("div", { style: box(iconX, 16, ICON, ICON, {
              borderRadius: 20, overflow: "hidden",
              backgroundColor: "rgba(9,13,22,0.56)",
              border: "1px solid " + (selected ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.09)"),
              boxShadow: selected ? "0 10px 24px rgba(0,0,0,0.48)" : "0 6px 14px rgba(0,0,0,0.28)"
            }) }, [
              h("div", { style: box(6, 6, ICON - 12, ICON - 12, {
                backgroundImage: "url(" + JSON.stringify(icon) + ")",
                backgroundSize: "contain", backgroundPosition: "center",
                backgroundRepeat: "no-repeat"
              }) })
            ]));
          } else {
            cell.push(brandBadge(app.appName, iconX, 16, ICON, 20));
          }
          var name = appLabel(app.appName);
          if (name.length > 20) name = name.slice(0, 19) + "\u2026";
          cell.push(h("div", { style: box(12, 104, cellW - 24, 30, {
            fontSize: 20, lineHeight: 30, textAlign: "center",
            whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
            fontWeight: selected ? "600" : "500",
            color: selected ? "#ffffff" : "#9fb0c9"
          }) }, [name]));
          return h("div", {
            attrs: { role: "button", "aria-label": appLabel(app.appName), tabindex: selected ? "0" : "-1" },
            style: box(x, y, cellW, tileH, {
              borderRadius: 24,
              backgroundColor: selected ? "rgba(38,48,70,0.95)" : "rgba(20,26,38,0.74)",
              backgroundImage: selected ?
                "linear-gradient(180deg, rgba(255,255,255,0.16), rgba(255,255,255,0.04))" :
                "linear-gradient(180deg, rgba(255,255,255,0.045), rgba(255,255,255,0.01))",
              border: selected ? "1px solid rgba(255,255,255,0.44)" : "1px solid rgba(255,255,255,0.08)",
              boxShadow: selected ? "0 18px 40px rgba(0,0,0,0.62)" : "0 8px 20px rgba(0,0,0,0.32)",
              transform: selected ? "scale(1.05)" : "scale(1)",
              transition: "transform 140ms ease-out, border-color 140ms ease-out, background-color 140ms ease-out",
              overflow: "hidden"
            }),
            on: { click: function (i) {
              return function () { vm.overlayIndex = i; vm.launchFocused(); };
            }(index) }
          }, cell);
        }

        // Inline keycap + action cue rendered below hero titles in View 1 & View 2.
        function okCue(x, y, dotColor, statusText, statusColor, portTag, actionVerb, bootTag) {
          var parts = [];
          if (dotColor) {
            parts.push(h("span", { style: {
              display: "inline-block", verticalAlign: "middle",
              width: s(9), height: s(9), borderRadius: s(5),
              backgroundColor: dotColor,
              boxShadow: dotColor === "#10b981" ? "0 0 10px rgba(16,185,129,0.75)" : "none",
              marginRight: s(10)
            } }));
          }
          if (statusText) {
            parts.push(h("span", { style: {
              display: "inline-block", verticalAlign: "middle",
              color: statusColor, fontWeight: "500"
            } }, [statusText]));
          }
          if (portTag) {
            if (parts.length) parts.push(h("span", { style: {
              display: "inline-block", verticalAlign: "middle",
              color: "rgba(148,163,184,0.45)", marginLeft: s(14), marginRight: s(14)
            } }, ["\u00b7"]));
            parts.push(h("span", { style: {
              display: "inline-block", verticalAlign: "middle",
              color: "rgba(148,163,184,0.72)", fontSize: s(20), fontWeight: "500",
              letterSpacing: s(0.5)
            } }, [portTag]));
          }
          if (bootTag) {
            if (parts.length) parts.push(h("span", { style: {
              display: "inline-block", verticalAlign: "middle",
              color: "rgba(148,163,184,0.45)", marginLeft: s(14), marginRight: s(14)
            } }, ["\u00b7"]));
            parts.push(h("span", { style: {
              display: "inline-block", verticalAlign: "middle",
              padding: s(1) + " " + s(10), borderRadius: s(8),
              backgroundColor: "rgba(56,189,248,0.14)",
              border: "1px solid rgba(56,189,248,0.34)",
              color: "#7dd3fc", fontSize: s(18), lineHeight: s(22),
              fontWeight: "600", letterSpacing: s(0.6)
            } }, [bootTag]));
          }
          if (actionVerb) {
            if (parts.length) parts.push(h("span", { style: {
              display: "inline-block", verticalAlign: "middle",
              color: "rgba(148,163,184,0.4)", marginLeft: s(16), marginRight: s(14)
            } }, ["\u00b7"]));
            parts.push(h("span", { style: {
              display: "inline-block", verticalAlign: "middle",
              color: "rgba(203,213,225,0.72)", fontSize: s(21), fontWeight: "400"
            } }, ["\u041d\u0430\u0442\u0438\u0441\u043d\u0456\u0442\u044c "]));
            parts.push(h("span", { style: {
              display: "inline-block", verticalAlign: "middle",
              marginLeft: s(6), marginRight: s(6),
              padding: s(2) + " " + s(10),
              borderRadius: s(8),
              backgroundColor: "rgba(255,255,255,0.08)",
              border: "1px solid rgba(255,255,255,0.28)",
              color: "#f8fafc", fontSize: s(15), lineHeight: s(20),
              fontWeight: "600", letterSpacing: s(0.8)
            } }, ["OK"]));
            parts.push(h("span", { style: {
              display: "inline-block", verticalAlign: "middle",
              color: "rgba(203,213,225,0.72)", fontSize: s(21), fontWeight: "400"
            } }, [" " + actionVerb]));
          }
          return h("div", { style: box(x, y, 1696, 36, {
            fontSize: 23, lineHeight: 34, whiteSpace: "nowrap", overflow: "hidden"
          }) }, parts);
        }

        // ---- fixed top bar (quiet context left, refined clock right) --------
        // [custom] top-left ALVIDAA wordmark + live count removed.
        var topLeftNodes = [];
        var clockChildren = [
          h("span", { style: { color: "#f8fafc" } }, [clock.h]),
          h("span", { style: { color: "rgba(255,255,255,0.34)" } }, [":"]),
          h("span", { style: { color: "rgba(255,255,255,0.90)" } }, [clock.m])
        ];
        if (clock.ampm) {
          clockChildren.push(h("span", { style: {
            fontSize: s(22), fontWeight: "500", letterSpacing: s(1.5),
            color: "rgba(148,163,184,0.75)", marginLeft: s(8)
          } }, [clock.ampm]));
        }
        var headerBar = h("div", {
          attrs: { "data-header-bar": "true" },
          style: {
            position: "absolute", left: "0", top: "0", width: "100%",
            height: s(180), pointerEvents: "none"
          }
        }, [
          h("div", { style: box(112, 66, 600, 28, {
            fontSize: 15, lineHeight: 24
          }) }, topLeftNodes),
          h("div", {
            attrs: { "data-clock": "true" },
            style: box(1280, 50, 528, 72, {
              textAlign: "right", fontSize: 64, lineHeight: 68,
              fontWeight: "400", letterSpacing: s(-1.5),
              textShadow: "0 2px 20px rgba(0,0,0,0.5)"
            })
          }, clockChildren),
          h("div", { style: box(1280, 122, 528, 30, {
            textAlign: "right", fontSize: 22, lineHeight: 28,
            color: "#c4d0e3", fontWeight: "600", letterSpacing: s(1.5),
            textShadow: "0 1px 10px rgba(0,0,0,0.5)"
          }) }, [dateText])
        ]);

        var nodes = [];

        // ---- view 1: hero title + sculptural inputs dock --------------------
        if (this.zone === "dock") {
          var focus = this.dockItems()[this.dock];
          if (focus) {
            var live = signalOf(focus);
            var rawName = this.sourceName(focus);
            var heroTitle = (this.moving && this.moveZone === "dock" ? "\u041f\u0435\u0440\u0435\u043c\u0456\u0449\u0435\u043d\u043d\u044f: " : "") +
              this.cleanDisplayName(rawName);
            var portLabel = text(focus.name);
            var showPort = portLabel && portLabel.toLowerCase() !== heroTitle.toLowerCase() ? portLabel : "";
            var focusIsBoot = this.isBootInput(focus);
            // [custom] inputs hero lives in the bottom band now (top band + 1080).
            nodes.push(h("div", { style: box(112, 1580, 1560, 96, {
              fontSize: 84, lineHeight: 92, fontWeight: "600",
              letterSpacing: s(-2),
              color: live ? "#f8fafc" : "#dce4f2",
              textShadow: "0 2px 24px rgba(0,0,0,0.55)",
              whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis"
            }) }, [heroTitle]));
            // [custom] connected / no-signal status and "Press OK" cue removed;
            // only a port / boot tag shows here when relevant.
            nodes.push(okCue(114, 1686, null, "", "",
              showPort, "", focusIsBoot ? "boot default" : ""));
          }
        }

        var dock = this.dockItems(), start = this.dockStart();
        // [custom] section eyebrow restored just above the inputs row (the "n of m"
        // counter stays gone; dimmed tiles at the edges signal more inputs).
        nodes.push(label(112, 1728, 20, "INPUTS & SOURCES", "rgba(214,223,238,0.82)", 600, {
          letterSpacing: s(2.4), lineHeight: 24, textShadow: "0 1px 10px rgba(0,0,0,0.55)"
        }));

        // Device art inside a square input tile: a Cobalt-safe PNG data URI via
        // background-image first, then div shapes, a glyph, or a drawn monitor.
        function inputArt(pngUri, shapeName, glyph, focused, dim) {
          if (pngUri) {
            return [h("div", {
              attrs: dim ? null : { "data-device-art": "png" },
              style: box(14, 34, ROW_TILE - 28, 112, {
                backgroundImage: "url(" + JSON.stringify(pngUri) + ")",
                backgroundSize: "contain", backgroundPosition: "center",
                backgroundRepeat: "no-repeat",
                opacity: dim ? "0.35" : (focused ? "1" : "0.85"),
                transition: "opacity 160ms ease-out"
              })
            })];
          }
          if (shapeName) {
            return [h("div", { style: box((ROW_TILE - 72) / 2, 56, 72, 72, {
              opacity: dim ? "0.65" : (focused ? "1" : "0.82")
            }) }, deviceShapes(shapeName, focused, 72))];
          }
          if (glyph) {
            return [h("div", { style: box(0, 54, ROW_TILE, 76, {
              fontSize: 56, lineHeight: 76, textAlign: "center",
              color: focused ? "#ffffff" : "#cbd5e1"
            }) }, [glyph])];
          }
          var ink = dim ? "rgba(148,163,184,0.5)" :
            (focused ? "rgba(255,255,255,0.9)" : "rgba(148,163,184,0.6)");
          var mid = ROW_TILE / 2;
          return [
            h("div", { style: box(mid - 28, 66, 56, 34, {
              border: Math.max(1, Math.round(3 * scale)) + "px solid " + ink, borderRadius: 6
            }) }),
            h("div", { style: box(mid - 2, 100, 4, 8, { backgroundColor: ink }) }),
            h("div", { style: box(mid - 12, 108, 24, 3, { backgroundColor: ink }) })
          ];
        }

        if (!dock.length && !this._payloadReceived) {
          // Placeholder tiles at final geometry until the first payload lands.
          var artTable = root.AlvidaaNativeDeviceArt;
          var fallbackPng = (artTable && artTable.pngs && artTable.pngFallback) ?
            allowedRaster(artTable.pngs[artTable.pngFallback]) : "";
          var fallbackShape = (artTable && artTable.fallback) || "";
          for (var ph = 0; ph < ROW_VISIBLE; ph++) {
            nodes.push(glassTile(112 + ph * ROW_PITCH, 1770, false,
              inputArt(fallbackPng, fallbackPng ? "" : fallbackShape, "", false, true),
              { "data-dock-placeholder": "true", "aria-hidden": "true" }));
          }
        } else if (!dock.length) {
          var dockEmpty = this.emptyState("inputs");
          nodes.push(label(112, 1800, 32, dockEmpty.title, "#e2e8f0", 600, {
            textShadow: "0 1px 10px rgba(0,0,0,0.55)"
          }));
          if (dockEmpty.hint) nodes.push(label(112, 1846, 22, dockEmpty.hint, "#cbd5e1", 500, {
            textShadow: "0 1px 10px rgba(0,0,0,0.55)"
          }));
        }

        nodes.push(slidingRow("inputs", 1770, dock.length, this.dock, this.zone === "dock",
          start, this.moving && this.moveZone === "dock", function (i, focused) {
            var input = dock[i];
            var liveInput = signalOf(input);
            var isBoot = vm.isBootInput(input);
            var fullName = vm.sourceName(input);
            var tile = [];
            // Ultra-minimal top-left status dot (quiet emerald glow when live, sky BOOT when pinned).
            if (liveInput) {
              tile.push(h("div", { style: box(16, 17, 8, 8, {
                borderRadius: 4, backgroundColor: "#10b981",
                boxShadow: "0 0 10px rgba(16,185,129,0.8)"
              }) }));
              tile.push(h("div", { style: box(30, 11, 58, 20, {
                fontSize: 15, lineHeight: 20, fontWeight: "700",
                letterSpacing: s(1.4),
                color: focused ? "#6ee7b7" : "#34d399"
              }) }, ["LIVE"]));
              if (isBoot) {
                tile.push(h("div", {
                  attrs: { "data-boot-badge": "true" },
                  style: box(92, 9, 66, 24, {
                    borderRadius: 10,
                    backgroundColor: "rgba(56,189,248,0.16)",
                    border: "1px solid rgba(56,189,248,0.38)",
                    fontSize: 14, lineHeight: 22, textAlign: "center",
                    fontWeight: "700", letterSpacing: s(1),
                    color: focused ? "#bae6fd" : "#7dd3fc"
                  })
                }, ["BOOT"]));
              }
            } else if (isBoot) {
              tile.push(h("div", { style: box(16, 17, 8, 8, {
                borderRadius: 4, backgroundColor: "#38bdf8",
                boxShadow: "0 0 10px rgba(56,189,248,0.7)"
              }) }));
              tile.push(h("div", {
                attrs: { "data-boot-badge": "true" },
                style: box(30, 11, 66, 20, {
                  fontSize: 15, lineHeight: 20, fontWeight: "700",
                  letterSpacing: s(1.4),
                  color: focused ? "#bae6fd" : "#7dd3fc"
                })
              }, ["BOOT"]));
            } else {
              tile.push(h("div", { style: box(16, 18, 6, 6, {
                borderRadius: 3, backgroundColor: focused ? "rgba(148,163,184,0.52)" : "rgba(148,163,184,0.22)"
              }) }));
            }
            var symbolUri = vm.deviceSymbolForInput(input, fullName);
            if (symbolUri) {
              tile.push(h("div", {
                attrs: { "data-device-art": "symbol" },
                style: box(0, 0, ROW_TILE, ROW_TILE, {
                  backgroundImage: "url(" + JSON.stringify(symbolUri) + ")",
                  backgroundSize: "contain", backgroundPosition: "center",
                  backgroundRepeat: "no-repeat"
                })
              }));
            } else {
              var pngUri = vm.deviceArtPngForInput(input, fullName);
              var shapeName = pngUri ? "" : vm.deviceArtName(fullName);
              tile = tile.concat(inputArt(pngUri, shapeName, text(input.glyph), focused, false));
            }
            if (focused) {
              tile.push(h("div", { style: box((ROW_TILE - 44) / 2, ROW_TILE - 16, 44, 3, {
                borderRadius: 2,
                backgroundColor: liveInput ? "#34d399" : (isBoot ? "#38bdf8" : "rgba(255,255,255,0.52)")
              }) }));
            }
            var tileAttrs = {
              role: "button", "data-dock-tile": "true",
              "aria-label": fullName, tabindex: focused ? "0" : "-1"
            };
            if (isBoot) tileAttrs["data-boot-input"] = "true";
            return {
              key: "input-" + input.sourceId,
              attrs: tileAttrs,
              visual: glassTile(0, 0, focused, tile),
              label: vm.cleanDisplayName(fullName),
              onClick: function () { vm.zone = "dock"; vm.dock = i; vm.activate(); }
            };
          }));

        // Whisper-quiet bottom cue that pressing Down opens Favorites, Apps & Settings.
        // Fades out cleanly while a bottom toast or boot-switch countdown pill is active.
        var nowCue = Date.now();
        var hudActive = Boolean(
          (this.autoSwitchAt && this.autoSwitchAt > nowCue && this.autoSwitchId != null) ||
          (this.toast && nowCue < this.toastUntil)
        );
        // [custom] inputs is the middle band; this cue points UP to apps.
        nodes.push(h("div", { style: box(0, 1132, 1920, 44, {
          textAlign: "center", pointerEvents: "none",
          opacity: hudActive ? "0" : "1", transition: "opacity 160ms ease-out"
        }) }, [
          cueCapsule([
            chevron("up"),
            "APPS"
          ])
        ]));
        // [custom] and this cue points DOWN to the system band (Settings & Launcher).
        nodes.push(h("div", { style: box(0, 2054, 1920, 44, {
          textAlign: "center", pointerEvents: "none",
          opacity: hudActive ? "0" : "1", transition: "opacity 160ms ease-out"
        }) }, [
          cueCapsule([
            "SETTINGS",
            chevron("down")
          ])
        ]));

        // ---- apps row (now the primary / top band) --------------------------
        // [custom] apps moved up to the top band (was 1080); inputs move down.
        var rowY = 0;
        // [custom] apps is the top band now; this cue points DOWN to inputs.
        nodes.push(h("div", { style: box(0, 974, 1920, 44, {
          textAlign: "center", pointerEvents: "none",
          opacity: hudActive ? "0" : "1", transition: "opacity 160ms ease-out"
        }) }, [
          cueCapsule([
            "INPUTS & SOURCES",
            chevron("down")
          ])
        ]));

        var appItems = this.appItems();
        var appStartIdx = this.appStart();

        if (this.zone === "apps") {
          var focusedItem = appItems[this.app];
          if (focusedItem) {
            var v2Title = focusedItem.kind === "apps" ? "\u0423\u0441\u0456 \u0437\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043a\u0438" :
              focusedItem.kind === "settings" ? "\u041d\u0430\u043b\u0430\u0448\u0442\u0443\u0432\u0430\u043d\u043d\u044f \u0422\u0412" :
              focusedItem.kind === "launcher" ? "\u041d\u0430\u043b\u0430\u0448\u0442\u0443\u0432\u0430\u043d\u043d\u044f \u0433\u043e\u043b\u043e\u0432\u043d\u043e\u0433\u043e \u0435\u043a\u0440\u0430\u043d\u0430" :
              (this.moving && this.moveZone === "apps" ? "\u041f\u0435\u0440\u0435\u043c\u0456\u0449\u0435\u043d\u043d\u044f: " : "") + focusedItem.label;
            // [custom] "Pinned favorite" sub + "Press OK to open" cue removed;
            // hero title nudged down to close the gap above the apps row.
            nodes.push(h("div", { style: box(112, rowY + 536, 1560, 96, {
              fontSize: 80, lineHeight: 88, fontWeight: "600",
              letterSpacing: s(-2), color: "#f8fafc",
              textShadow: "0 2px 24px rgba(0,0,0,0.55)",
              whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis"
            }) }, [v2Title]));
          }
        }

        // [custom] section eyebrow restored just above the apps row (the "n of m"
        // meta stays gone; dimmed tiles at the edges signal overflow).
        nodes.push(label(112, rowY + 648, 20, "APPS", "rgba(214,223,238,0.82)", 600, {
          letterSpacing: s(2.4), lineHeight: 24, textShadow: "0 1px 10px rgba(0,0,0,0.55)"
        }));

        // Apps row, clean-home style: bare icons that fill their rounded tile.
        nodes.push(slidingRow("apps", rowY + 690, appItems.length, this.app, this.zone === "apps",
          appStartIdx, this.moving && this.moveZone === "apps", function (ai, focused) {
            var item = appItems[ai];
            // An owner-supplied icon is a clear symbol, drawn on the same glass
            // as the input tiles; the TV's own icons are full-bleed squares.
            var visual = item.glass ? glassTile(0, 0, focused, [h("div", {
              attrs: { "data-favorite-icon": "true", "aria-label": item.label || "" },
              style: box(0, 0, ROW_TILE, ROW_TILE, {
                backgroundImage: "url(" + JSON.stringify(item.icon) + ")",
                backgroundSize: "contain", backgroundPosition: "center",
                backgroundRepeat: "no-repeat"
              })
            })]) : null;
            return {
              key: "app-" + item.appId,
              attrs: { role: "button", "aria-label": item.label,
                tabindex: vm.zone === "apps" && vm.app === ai ? "0" : "-1" },
              visual: visual || (item.icon ? h("div", {
                attrs: { "data-favorite-icon": "true", "aria-label": item.label || "" },
                style: box(0, 0, ROW_TILE, ROW_TILE, {
                  borderRadius: ROW.radius,
                  backgroundImage: "url(" + JSON.stringify(item.icon) + ")",
                  backgroundSize: "contain", backgroundPosition: "center",
                  backgroundRepeat: "no-repeat"
                })
              }) : brandBadge(item.label, 0, 0, ROW_TILE, ROW.radius)),
              label: item.label,
              onClick: function () { vm.zone = "apps"; vm.app = ai; vm.activate(); }
            };
          }));

        // ---- system row (Settings & Launcher): the third / bottom band ------
        // [custom] split off the apps row; reached by stepping Down past inputs.
        var sysY = 2160;
        // Up-cue points back to the inputs band.
        nodes.push(h("div", { style: box(0, sysY + 52, 1920, 44, {
          textAlign: "center", pointerEvents: "none"
        }) }, [
          cueCapsule([
            chevron("up"),
            "INPUTS & SOURCES"
          ])
        ]));
        nodes.push(label(112, sysY + 648, 20, "SETTINGS", "rgba(214,223,238,0.82)", 600, {
          letterSpacing: s(2.4), lineHeight: 24, textShadow: "0 1px 10px rgba(0,0,0,0.55)"
        }));
        var sysItems = this.systemItems();
        if (this.zone === "system") {
          var sysFocus = sysItems[this.sys];
          if (sysFocus) {
            nodes.push(h("div", { style: box(112, sysY + 536, 1560, 96, {
              fontSize: 80, lineHeight: 88, fontWeight: "600",
              letterSpacing: s(-2), color: "#f8fafc",
              textShadow: "0 2px 24px rgba(0,0,0,0.55)",
              whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis"
            }) }, [sysFocus.kind === "launcher" ? "\u041d\u0430\u043b\u0430\u0448\u0442\u0443\u0432\u0430\u043d\u043d\u044f \u0433\u043e\u043b\u043e\u0432\u043d\u043e\u0433\u043e \u0435\u043a\u0440\u0430\u043d\u0430" : "\u041d\u0430\u043b\u0430\u0448\u0442\u0443\u0432\u0430\u043d\u043d\u044f \u0422\u0412"]));
          }
        }
        nodes.push(slidingRow("system", sysY + 690, sysItems.length, this.sys, this.zone === "system",
          this.rowStart(sysItems.length, this.sys), false, function (si, sFocused) {
            var sItem = sysItems[si];
            var sDoorSymbol = vm.doorSymbol(sItem.kind);
            var sDoorPng = sDoorSymbol ? "" : vm.doorArtPng(sItem.kind);
            var art = sDoorSymbol ? h("div", {
              attrs: { "data-door-art": sItem.kind, "data-door-symbol": "true" },
              style: box(0, 0, ROW_TILE, ROW_TILE, {
                backgroundImage: "url(" + JSON.stringify(sDoorSymbol) + ")",
                backgroundSize: "contain", backgroundPosition: "center",
                backgroundRepeat: "no-repeat"
              })
            }) : sDoorPng ? h("div", {
              attrs: { "data-door-art": sItem.kind },
              style: box(12, 24, ROW_TILE - 24, ROW_TILE - 48, {
                backgroundImage: "url(" + JSON.stringify(sDoorPng) + ")",
                backgroundSize: "contain", backgroundPosition: "center",
                backgroundRepeat: "no-repeat",
                opacity: sFocused ? "1" : "0.80", transition: "opacity 160ms ease-out"
              })
            }) : h("div", { style: box(0, 46, ROW_TILE, 78, {
              fontSize: 60, lineHeight: 78, textAlign: "center",
              color: sItem.accent || (sFocused ? "#ffffff" : "#cbd5e1")
            }) }, [sItem.glyph]);
            return {
              key: "system-" + sItem.kind,
              attrs: { role: "button", "aria-label": sItem.label, tabindex: sFocused ? "0" : "-1" },
              visual: glassTile(0, 0, sFocused, [art]),
              label: sItem.label,
              onClick: function () { vm.zone = "system"; vm.sys = si; vm.activate(); }
            };
          }));

        var panY = this.zone === "system" ? -2160 * scale :
          this.zone === "dock" ? -1080 * scale : 0;
        var stage = h("div", { style: {
          position: "absolute", left: "0", top: "0", width: "100%",
          height: 3240 * scale + "px",
          transform: "translateY(" + panY + "px)",
          // Instant on purpose: a pan moves a stage three screens tall,
          // which the TV draws unevenly.
          transition: "none"
        } }, nodes);

        var wallpaper = this.activeWallpaper();
        var videoWall = this.nativeBackdrop() ? "" : this.videoWallpaper();
        var nativeOn = this.nativeVideo === "playing";
        var artMap = root.AlvidaaNativeInputArt;
        var hasCustomArt = Boolean(artMap && (this.activeArt || this.outgoingArt));

        var artLayers = [];
        if (artMap) {
          if (this.outgoingArt) {
            artLayers.push(h("div", {
              attrs: { "data-input-art": String(this.outgoingArtId), "data-art-layer": "outgoing" },
              style: {
                position: "absolute", left: "0", top: "0", width: "100%", height: "100%",
                pointerEvents: "none",
                backgroundImage: "url(" + JSON.stringify(this.outgoingArt) + ")",
                backgroundSize: "cover", backgroundPosition: "center",
                opacity: this.outgoingArtOpacity,
                transition: "opacity 300ms ease-out"
              }
            }));
          }
          if (this.activeArt) {
            artLayers.push(h("div", {
              attrs: { "data-input-art": String(this.activeArtId), "data-art-layer": "incoming" },
              style: {
                position: "absolute", left: "0", top: "0", width: "100%", height: "100%",
                pointerEvents: "none",
                backgroundImage: "url(" + JSON.stringify(this.activeArt) + ")",
                backgroundSize: "cover", backgroundPosition: "center",
                opacity: this.artIncomingOpacity,
                transition: "opacity 300ms ease-out"
              }
            }));
          }
        }

        var layers = [
          (videoWall && !reduceMotion) ? h("video", {
            attrs: {
              src: videoWall, autoplay: "autoplay", loop: "loop", muted: "muted",
              playsinline: "playsinline", poster: wallpaper || "",
              "data-wallpaper-video": "true", "aria-hidden": "true"
            },
            domProps: { muted: true, playsInline: true },
            hook: { insert: function (vnode) { autoplayVideo(vnode.elm); } },
            on: { loadeddata: function (e) { autoplayVideo(e.currentTarget); },
              canplay: function (e) { autoplayVideo(e.currentTarget); } },
            style: {
              position: "absolute", left: "0", top: "0", width: "100%", height: "100%",
              objectFit: "cover", pointerEvents: "none"
            }
          }) : (wallpaper && !nativeOn) ? h("div", { style: {
            position: "absolute", left: "0", top: "0", width: "100%", height: "100%",
            backgroundImage: "url(" + JSON.stringify(wallpaper) + ")",
            backgroundSize: "cover", backgroundPosition: "center"
          } }) : h("div", { style: {
            position: "absolute", left: "0", top: "0", width: "100%", height: "100%",
            pointerEvents: "none",
            backgroundImage: "linear-gradient(180deg, rgba(56,189,248,0.08), rgba(99,102,241,0.03) 45%, rgba(7,8,12,0) 75%)"
          } })
        ].concat(artLayers).concat([
          // Bottom-weighted vignette keeps the upper gallery artwork luminous
          // while guaranteeing high contrast beneath the hero title & dock.
          h("div", { style: {
            position: "absolute", left: "0", top: "0", width: "100%", height: "100%",
            pointerEvents: "none",
            backgroundImage: hasCustomArt ?
              "linear-gradient(180deg, rgba(6,8,14,0.34) 0%, rgba(6,8,14,0.46) 50%, rgba(6,8,14,0.78) 100%)" :
              "linear-gradient(180deg, rgba(5,7,12,0.06) 0%, rgba(5,7,12,0.16) 46%, rgba(5,7,12,0.72) 100%)"
          } })
        ]).concat((function () {
          var colourMap = root.AlvidaaNativeAppColours;
          if (!colourMap || typeof colourMap !== "object") return [];
          return [h("div", {
            attrs: { "data-app-tint": "true" },
            style: {
              position: "absolute", left: "0", top: "0", width: "100%", height: "100%",
              pointerEvents: "none",
              backgroundColor: vm.tintColour || "rgba(6,8,12,0)",
              opacity: vm.tintOpacity * TINT_MAX_OPACITY,
              transition: "opacity 350ms ease-out, background-color 350ms ease-out"
            }
          })];
        })()).concat(this.showSnow() ? snowNodes(h, scale, snowRunning, snowEls) : []).concat([
          stage,
          headerBar,
          (function () {
            var nowMs = Date.now();
            var isAutoSwitch = Boolean(vm.autoSwitchAt && vm.autoSwitchAt > nowMs && vm.autoSwitchId != null);
            var isToast = Boolean(vm.toast && nowMs < vm.toastUntil);
            var hudVisible = isAutoSwitch || isToast;
            var msg = "";
            if (isAutoSwitch) {
              var rem = Math.max(1, Math.ceil((vm.autoSwitchAt - nowMs) / 1000));
              msg = "\u041f\u0435\u0440\u0435\u043c\u0438\u043a\u0430\u0454\u043c\u043e \u043d\u0430 " + vm.autoSwitchName + " \u0447\u0435\u0440\u0435\u0437 " + rem + " \u0441. \u041d\u0430\u0442\u0438\u0441\u043d\u0456\u0442\u044c \u0431\u0443\u0434\u044c-\u044f\u043a\u0443 \u043a\u043d\u043e\u043f\u043a\u0443, \u0449\u043e\u0431 \u043b\u0438\u0448\u0438\u0442\u0438\u0441\u044f";
            } else if (isToast) {
              msg = vm.toast;
            }
            return h("div", {
              attrs: { role: "status", "aria-live": "polite" },
              style: {
                position: "absolute",
                left: "50%",
                bottom: 56 * scale + "px",
                transform: "translateX(-50%)" + (hudVisible ? " translateY(0)" : " translateY(8px)"),
                opacity: hudVisible ? 1 : 0,
                visibility: hudVisible ? "visible" : "hidden",
                transition: "opacity 180ms ease-out, transform 180ms ease-out",
                pointerEvents: "none",
                padding: (11 * scale) + "px " + (28 * scale) + "px",
                borderRadius: (26 * scale) + "px",
                backgroundColor: isAutoSwitch ? "rgba(12, 22, 38, 0.95)" : "rgba(15, 23, 42, 0.92)",
                border: isAutoSwitch ? "1px solid rgba(56, 189, 248, 0.48)" : "1px solid rgba(255, 255, 255, 0.20)",
                boxShadow: isAutoSwitch ? "0 14px 38px rgba(0, 0, 0, 0.70)" : "0 12px 32px rgba(0, 0, 0, 0.58)",
                fontSize: (22 * scale) + "px",
                lineHeight: (30 * scale) + "px",
                fontWeight: "500",
                color: "#f8fafc",
                whiteSpace: "nowrap"
              }
            }, [msg]);
          }())
        ]);

        // ---- the app list overlay (polished gallery drawer) ----------------
        if (this.overlay) {
          var panelX = 64, panelY = 92, panelW = 1792, panelH = 896;
          var pad = OVERLAY_PAD, gutter = OVERLAY_GUTTER;
          var tileW = (panelW - 2 * pad - (OVERLAY_COLS - 1) * gutter) / OVERLAY_COLS;
          var listY = 128;
          var headerH = 58;
          var rows = Math.max(1, Math.floor((panelH - listY - pad) / OVERLAY_CELL));
          var layout = this.overlayLayout();
          var spans = this.overlaySpans();
          var flatList = this.overlayList();
          var focusedApp = flatList[this.overlayIndex] || null;
          var groupName = null;
          if (spans) {
            for (var gs = 0; gs < spans.length; gs++) {
              if (this.overlayIndex >= spans[gs].start &&
                  this.overlayIndex < spans[gs].start + spans[gs].count) {
                groupName = spans[gs].name;
                break;
              }
            }
          }
          var shown = flatList.length;
          var focusAccent = focusedApp ? brand(focusedApp.appName) : "#38bdf8";
          var focusAura = focusedApp ? brandGlow(focusedApp.appName, 0.16) : "rgba(56,189,248,0.12)";
          var metaChildren = [
            h("span", { style: {
              display: "inline-block", verticalAlign: "middle",
              padding: s(2) + " " + s(10), borderRadius: s(8),
              backgroundColor: "rgba(255,255,255,0.06)",
              border: "1px solid rgba(255,255,255,0.10)",
              fontSize: s(16), lineHeight: s(22), fontWeight: "600",
              letterSpacing: s(1.4), textTransform: "uppercase",
              color: "#cbd5e1", marginRight: s(12)
            } }, [groupName || "\u0417\u0410\u0421\u0422\u041e\u0421\u0423\u041d\u041a\u0418"]),
            h("span", { style: {
              display: "inline-block", verticalAlign: "middle",
              fontSize: s(20), fontWeight: "500", color: "#94a3b8"
            } }, [shown ? ((this.overlayIndex + 1) + " \u0437 " + shown) : "\u043d\u0435\u043c\u0430\u0454 \u0437\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043a\u0456\u0432"])
          ];
          var panel = [
            // Subtle focused-app ambient studio spotlight in the upper-left corner.
            h("div", { style: box(0, 0, panelW, 320, {
              pointerEvents: "none",
              backgroundImage: "radial-gradient(ellipse at 18% 0%, " + focusAura + ", rgba(0,0,0,0) 64%)"
            }) }),
            specularEdge(panelW, 44, 0.44),
            h("div", { style: box(pad, 32, 4, 52, {
              borderRadius: 2, backgroundColor: focusAccent
            }) }),
            h("div", { style: box(pad + 20, 24, panelW - 2 * pad - 430, 36, {
              fontSize: 30, lineHeight: 36, fontWeight: "600", color: "#f8fafc",
              letterSpacing: s(-0.4), whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis"
            }) }, [focusedApp ? (appLabel(focusedApp.appName) || "\u0417\u0410\u0421\u0422\u041e\u0421\u0423\u041d\u041a\u0418") : "\u0417\u0410\u0421\u0422\u041e\u0421\u0423\u041d\u041a\u0418"]),
            h("div", { style: box(pad + 20, 66, panelW - 2 * pad - 430, 30, {
              lineHeight: 30, whiteSpace: "nowrap", overflow: "hidden"
            }) }, metaChildren),
            h("div", { style: box(panelW - pad - 360, 38, 360, 40, {
              borderRadius: 18,
              backgroundColor: "rgba(255,255,255,0.045)",
              border: "1px solid rgba(255,255,255,0.10)",
              fontSize: 18, lineHeight: 38, textAlign: "center",
              fontWeight: "500", color: "#94a3b8"
            }) }, ["OK: \u0432\u0456\u0434\u043a\u0440\u0438\u0442\u0438 \u00b7 \u041d\u0430\u0437\u0430\u0434: \u0437\u0430\u043a\u0440\u0438\u0442\u0438"]),
            h("div", { style: box(pad, 108, panelW - 2 * pad, 1, {
              pointerEvents: "none",
              backgroundImage: "linear-gradient(90deg, rgba(255,255,255,0.14), rgba(255,255,255,0.04) 65%, rgba(255,255,255,0))"
            }) })
          ];
          var ovScroll = null;
          if (!this.apps.length) {
            var ovEmpty = this.emptyState("apps");
            panel.push(label(pad, listY + 16, 30, ovEmpty.title, "#e2e8f0", 600));
            if (ovEmpty.hint) panel.push(label(pad, listY + 60, 22, ovEmpty.hint, "#94a3b8", 500));
          } else if (!layout) {
            var totalFlatRows = Math.ceil(this.apps.length / OVERLAY_COLS);
            var firstRow = Math.max(0, Math.floor(this.overlayIndex / OVERLAY_COLS) - rows + 1);
            var first = firstRow * OVERLAY_COLS;
            for (var a = first; a < this.apps.length; a++) {
              var row = Math.floor((a - first) / OVERLAY_COLS), col = a % OVERLAY_COLS;
              if (row >= rows) break;
              panel.push(overlayCell(this.apps[a], this.overlayIndex === a, a,
                pad + col * (tileW + gutter), listY + row * OVERLAY_CELL, tileW));
            }
            ovScroll = scrollIndicator(panelW - 24, listY, panelH - listY - pad, firstRow, rows, totalFlatRows);
          } else {
            var focusedSlot = 0;
            for (var lr = 0; lr < layout.length; lr++) {
              if (layout[lr].cells && this.overlayIndex >= layout[lr].start &&
                  this.overlayIndex < layout[lr].start + layout[lr].cells.length) {
                focusedSlot = lr;
                break;
              }
            }
            var groupCounts = {};
            if (spans) {
              for (var gc = 0; gc < spans.length; gc++) groupCounts[spans[gc].name] = spans[gc].count;
            }
            // Pixel-budget windowing so compact group headers don't leave a
            // blank lower quarter of the panel when more rows fit cleanly.
            var maxBottom = panelH - pad;
            var gFirst = 0;
            var needH = function (slotObj) { return slotObj.header ? headerH : OVERLAY_CELL; };
            var sumUpTo = function (fromIdx, toIdx) {
              var total = listY;
              for (var k = fromIdx; k <= toIdx; k++) {
                total += (k === toIdx && !layout[k].header) ? (OVERLAY_CELL - 24) : needH(layout[k]);
              }
              return total;
            };
            while (gFirst < focusedSlot && sumUpTo(gFirst, focusedSlot) > maxBottom) gFirst++;
            var y = listY, shownSlots = 0;
            for (var vr = gFirst; vr < layout.length; vr++) {
              var slot = layout[vr];
              var req = slot.header ? headerH : (OVERLAY_CELL - 24);
              if (y + req > maxBottom) break;
              if (slot.header) {
                // Do not render an orphan group heading at the bottom edge if its first row won't fit.
                if (vr + 1 < layout.length && y + headerH + (OVERLAY_CELL - 24) > maxBottom) break;
                var cnt = groupCounts[slot.header];
                panel.push(h("div", { style: box(pad, y + 18, panelW - 2 * pad, 24, {
                  fontSize: 18, lineHeight: 24, fontWeight: "600",
                  letterSpacing: s(2.2), textTransform: "uppercase", color: "#94a3b8"
                }) }, [
                  slot.header,
                  cnt != null ? h("span", { style: {
                    marginLeft: s(10), fontSize: s(16), fontWeight: "500",
                    letterSpacing: "0", textTransform: "none", color: "#94a3b8"
                  } }, [String(cnt)]) : ""
                ]));
                panel.push(h("div", { style: box(pad, y + 46, panelW - 2 * pad, 1, {
                  pointerEvents: "none",
                  backgroundImage: "linear-gradient(90deg, rgba(255,255,255,0.09), rgba(255,255,255,0) 55%)"
                }) }));
                y += headerH;
              } else {
                for (var cc = 0; cc < slot.cells.length; cc++) {
                  panel.push(overlayCell(slot.cells[cc], this.overlayIndex === slot.start + cc,
                    slot.start + cc, pad + cc * (tileW + gutter), y, tileW));
                }
                y += OVERLAY_CELL;
              }
              shownSlots++;
            }
            ovScroll = scrollIndicator(panelW - 24, listY, panelH - listY - pad, gFirst, Math.max(1, shownSlots), layout.length);
          }
          if (ovScroll) panel.push(ovScroll);
          layers.push(h("div", { style: {
            position: "absolute", left: "0", top: "0", width: "100%", height: "100%",
            backgroundColor: "rgba(3,5,10,0.85)"
          } }, [
            h("div", {
              attrs: { "data-overlay-panel": "true" },
              style: box(panelX, panelY, panelW, panelH, {
                borderRadius: 44, backgroundColor: "rgba(11,15,24,0.95)",
                border: "1px solid rgba(255,255,255,0.14)",
                boxShadow: "0 36px 96px rgba(0,0,0,0.78)",
                overflow: "hidden"
              })
            }, panel)
          ]));
        }

        // ---- the launcher settings layer (unified dark-glass treatment) ----
        if (this.settings) {
          var spX = 440, spY = 96, spW = 1040, spH = 888;
          var spPanel = [specularEdge(spW, 44, 0.35)];
          var activeGroup = this.savedGroups()[this.groupIndex];
          var nameTitle = this.nameMode === "create-group" ? "\u041d\u043e\u0432\u0430 \u0433\u0440\u0443\u043f\u0430" :
            this.nameMode === "rename-group" ? "\u041d\u0430\u0437\u0432\u0430 \u0433\u0440\u0443\u043f\u0438" : "\u041d\u0430\u0437\u0432\u0430 \u0432\u0445\u043e\u0434\u0443";
          var spTitles = { root: "\u041d\u0430\u043b\u0430\u0448\u0442\u0443\u0432\u0430\u043d\u043d\u044f \u0433\u043e\u043b\u043e\u0432\u043d\u043e\u0433\u043e \u0435\u043a\u0440\u0430\u043d\u0430", apps: "\u0417\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043a\u0438",
            inputs: "\u0412\u0445\u043e\u0434\u0438", "input-order": "\u041f\u043e\u0440\u044f\u0434\u043e\u043a \u0432\u0445\u043e\u0434\u0456\u0432",
            groups: "\u0413\u0440\u0443\u043f\u0438 \u0437\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043a\u0456\u0432",
            group: activeGroup ? activeGroup.name : "\u0413\u0440\u0443\u043f\u0430",
            "group-members": "\u0417\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043a\u0438 \u0432 \u0433\u0440\u0443\u043f\u0456",
            "delete-group": "\u0412\u0438\u0434\u0430\u043b\u0438\u0442\u0438 \u0433\u0440\u0443\u043f\u0443?",
            name: nameTitle };
          var spHints = {
            root: "OK: \u0432\u0438\u0431\u0440\u0430\u0442\u0438 \u00b7 \u2039 \u203a: \u0437\u043c\u0456\u043d\u0438\u0442\u0438 \u00b7 \u041d\u0430\u0437\u0430\u0434: \u0437\u0430\u043a\u0440\u0438\u0442\u0438",
            apps: "OK: \u043f\u043e\u043a\u0430\u0437\u0430\u0442\u0438 \u0447\u0438 \u043f\u0440\u0438\u0445\u043e\u0432\u0430\u0442\u0438 \u00b7 \u041d\u0430\u0437\u0430\u0434: \u043f\u043e\u0432\u0435\u0440\u043d\u0443\u0442\u0438\u0441\u044f",
            inputs: "OK: \u043f\u0435\u0440\u0435\u0439\u043c\u0435\u043d\u0443\u0432\u0430\u0442\u0438 \u00b7 \u2039 \u203a: \u043f\u043e\u043a\u0430\u0437\u0430\u0442\u0438 \u0447\u0438 \u043f\u0440\u0438\u0445\u043e\u0432\u0430\u0442\u0438 \u00b7 \u041d\u0430\u0437\u0430\u0434: \u043f\u043e\u0432\u0435\u0440\u043d\u0443\u0442\u0438\u0441\u044f",
            "input-order": "\u2039 \u203a: \u043f\u0435\u0440\u0435\u0441\u0443\u043d\u0443\u0442\u0438 \u00b7 \u041d\u0430\u0437\u0430\u0434: \u043f\u043e\u0432\u0435\u0440\u043d\u0443\u0442\u0438\u0441\u044f",
            groups: "OK: \u0432\u0438\u0431\u0440\u0430\u0442\u0438 \u00b7 \u041d\u0430\u0437\u0430\u0434: \u043f\u043e\u0432\u0435\u0440\u043d\u0443\u0442\u0438\u0441\u044f",
            group: "OK: \u0432\u0438\u0431\u0440\u0430\u0442\u0438 \u00b7 \u041d\u0430\u0437\u0430\u0434: \u043f\u043e\u0432\u0435\u0440\u043d\u0443\u0442\u0438\u0441\u044f",
            "group-members": "OK: \u0434\u043e\u0434\u0430\u0442\u0438 \u0447\u0438 \u043f\u0440\u0438\u0431\u0440\u0430\u0442\u0438 \u00b7 \u041d\u0430\u0437\u0430\u0434: \u043f\u043e\u0432\u0435\u0440\u043d\u0443\u0442\u0438\u0441\u044f",
            "delete-group": "OK: \u0432\u0438\u0431\u0440\u0430\u0442\u0438 \u00b7 \u041d\u0430\u0437\u0430\u0434: \u0441\u043a\u0430\u0441\u0443\u0432\u0430\u0442\u0438",
            name: "OK: \u0432\u0432\u0435\u0441\u0442\u0438 \u0441\u0438\u043c\u0432\u043e\u043b \u00b7 \u041d\u0430\u0437\u0430\u0434: \u0441\u043a\u0430\u0441\u0443\u0432\u0430\u0442\u0438"
          };
          spPanel.push(h("div", { style: box(56, 32, spW - 112, 30, {
            fontSize: 26, lineHeight: 30, fontWeight: "600",
            color: "#cbd5e1", letterSpacing: s(1)
          }) }, [spTitles[this.settingsPage] || "\u041d\u0430\u043b\u0430\u0448\u0442\u0443\u0432\u0430\u043d\u043d\u044f \u0433\u043e\u043b\u043e\u0432\u043d\u043e\u0433\u043e \u0435\u043a\u0440\u0430\u043d\u0430"]));
          spPanel.push(h("div", { style: box(56, 68, spW - 112, 26, {
            fontSize: 20, lineHeight: 26, fontWeight: "400", color: "#94a3b8"
          }) }, [spHints[this.settingsPage] || ""]));
          spPanel.push(h("div", { style: box(56, 98, spW - 112, 1, {
            pointerEvents: "none",
            backgroundImage: "linear-gradient(90deg, rgba(255,255,255,0.12), rgba(255,255,255,0.03) 65%, rgba(255,255,255,0))"
          }) }));

          if (this.settingsPage === "name") {
            var isGroupName = this.nameMode === "create-group" || this.nameMode === "rename-group";
            var nameLimit = isGroupName ? GROUP_NAME_MAX : NAME_MAX;
            var nameCount = isGroupName ? utf8Bytes(this.nameDraft) : this.nameDraft.length;
            spPanel.push(h("div", { style: box(56, 118, spW - 112, 84, {
              borderRadius: 20, backgroundColor: "rgba(255,255,255,0.05)",
              border: "1px solid rgba(255,255,255,0.16)"
            }) }, [
              h("div", { style: box(24, 0, spW - 112 - 130, 84, {
                fontSize: 34, lineHeight: 84, color: "#f8fafc",
                whiteSpace: "nowrap", overflow: "hidden"
              }) }, [this.nameDraft,
                h("span", { style: { color: "#38bdf8" } }, ["\u258c"])]),
              h("div", { style: box(spW - 112 - 104, 0, 80, 84, {
                fontSize: 22, lineHeight: 84, textAlign: "right", color: "#94a3b8"
              }) }, [nameCount + "/" + nameLimit])
            ]));
            var kbCellW = (spW - 112) / KB_COLS, kbCellH = 74, kbGridY = 226;
            for (var kb = 0; kb < KB_CELLS.length; kb++) {
              var kbFocused = this.nameIndex === kb;
              var kbAction = kb >= KB_CELLS.length - 4;
              var isDone = KB_CELLS[kb] === "DONE";
              spPanel.push(h("div", {
                attrs: { role: "button", "aria-label": KB_CELLS[kb], tabindex: kbFocused ? "0" : "-1" },
                style: box(56 + (kb % KB_COLS) * kbCellW,
                  kbGridY + Math.floor(kb / KB_COLS) * (kbCellH + 8),
                  kbCellW - 8, kbCellH, {
                  borderRadius: 14,
                  backgroundColor: kbFocused ?
                    (isDone ? "rgba(56,189,248,0.28)" : "rgba(255,255,255,0.14)") :
                    (isDone ? "rgba(56,189,248,0.10)" : "rgba(255,255,255,0.04)"),
                  border: "1px solid " + (kbFocused ?
                    (isDone ? "rgba(125,211,252,0.75)" : "rgba(255,255,255,0.38)") :
                    (isDone ? "rgba(56,189,248,0.25)" : "rgba(255,255,255,0.06)")),
                  boxShadow: kbFocused ? "0 8px 20px rgba(0,0,0,0.42)" : "0 0 0 rgba(0,0,0,0)",
                  transform: kbFocused ? "scale(1.03)" : "scale(1)",
                  transition: "transform 120ms ease-out, border-color 120ms ease-out, background-color 120ms ease-out",
                  fontSize: kbAction ? 15 : 25, lineHeight: kbCellH,
                  textAlign: "center", fontWeight: "600",
                  letterSpacing: kbAction ? s(0.8) : "0",
                  color: kbFocused ? "#ffffff" : (isDone ? "#7dd3fc" : "#94a3b8"),
                  overflow: "hidden"
                })
              }, [KB_LABELS[KB_CELLS[kb]] || KB_CELLS[kb]]));
            }
          } else {
            var spRows = this.settingsRows();
            var spListY = 116, spRowH = 86;
            var spVisible = Math.max(1, Math.floor((spH - spListY - 48) / spRowH));
            var spFirst = Math.max(0, Math.min(this.settingsIndex - spVisible + 1,
              Math.max(0, spRows.length - spVisible)));
            if (!spRows.length) {
              var spEmpty = this.emptyState(
                (this.settingsPage === "inputs" || this.settingsPage === "input-order") ? "inputs" : "apps");
              spPanel.push(label(56, spListY + 8, 26, spEmpty.title, "#e2e8f0", 600));
              if (spEmpty.hint) spPanel.push(label(56, spListY + 48, 20, spEmpty.hint, "#94a3b8", 500));
            }
            for (var ri = spFirst; ri < spRows.length && ri < spFirst + spVisible; ri++) {
              var spRow = spRows[ri];
              var spFocused = this.settingsIndex === ri;
              var spRowY = spListY + (ri - spFirst) * spRowH;
              var rowCardH = spRowH - 12;
              var spInner = [];
              if (spFocused) {
                spInner.push(h("div", { style: box(0, 14, 3, rowCardH - 28, {
                  borderRadius: 2, backgroundColor: "#38bdf8"
                }) }));
              }
              var spMainH = spRow.sub ? 30 : rowCardH;
              spInner.push(h("div", { style: box(24, spRow.sub ? 10 : 0, spW - 112 - 300, spMainH, {
                fontSize: 24, lineHeight: spMainH, fontWeight: "600",
                color: spFocused ? "#ffffff" : "#cbd5e1",
                whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis"
              }) }, [spRow.label]));
              if (spRow.sub) {
                spInner.push(h("div", { style: box(24, 40, spW - 112 - 300, 26, {
                  fontSize: 20, lineHeight: 26, color: "#94a3b8",
                  whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis"
                }) }, [spRow.sub]));
              }
              if (spRow.value) {
                var valPositive = spRow.value === "\u0443\u0432\u0456\u043c\u043a." || spRow.value === "\u043f\u043e\u043a\u0430\u0437\u0430\u043d\u043e" || spRow.value === "\u0441\u0432\u043e\u044f \u043d\u0430\u0437\u0432\u0430" || spRow.value === "\u0443 \u0433\u0440\u0443\u043f\u0456";
                var valAccent = spRow.value === "12 \u0433\u043e\u0434" || spRow.value === "\u0441\u0442\u0430\u0440\u0442" ||
                  / \u0445\u0432$/.test(spRow.value) ||
                  (spRow.kind === "boot-input" && spRow.value !== "\u0432\u0438\u043c\u043a.") ||
                  (spRow.kind === "wallpaper" && spRow.value !== "\u0422\u0435\u043c\u043d\u0438\u0439 \u043c\u0456\u043d\u0456\u043c\u0430\u043b\u0456\u0437\u043c") ||
                  (spRow.kind === "input-order-item" && spRow.value !== "\u043f\u0440\u0438\u0445\u043e\u0432\u0430\u043d\u043e");
                spInner.push(h("div", { style: box(spW - 112 - 274, (rowCardH - 36) / 2, 220, 34, {
                  borderRadius: 18,
                  padding: "0 " + s(14),
                  whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                  backgroundColor: valPositive ? "rgba(16,185,129,0.16)" :
                    valAccent ? "rgba(56,189,248,0.14)" : "rgba(255,255,255,0.05)",
                  border: "1px solid " + (valPositive ? "rgba(52,211,153,0.34)" :
                    valAccent ? "rgba(56,189,248,0.32)" : "rgba(255,255,255,0.09)"),
                  fontSize: 20, lineHeight: 34, textAlign: "center",
                  fontWeight: "600",
                  color: valPositive ? "#34d399" : valAccent ? "#7dd3fc" : "#94a3b8"
                }) }, [spRow.value]));
              } else {
                spInner.push(h("div", { style: box(spW - 112 - 52, 0, 28, rowCardH, {
                  fontSize: 28, lineHeight: rowCardH, textAlign: "right", fontWeight: "300",
                  color: spFocused ? "rgba(255,255,255,0.75)" : "rgba(148,163,184,0.35)"
                }) }, ["\u203a"]));
              }
              spPanel.push(h("div", {
                attrs: { role: "button", "aria-label": spRow.speak || spRow.label, tabindex: spFocused ? "0" : "-1" },
                style: box(56, spRowY, spW - 112, rowCardH, {
                  borderRadius: 18,
                  backgroundColor: spFocused ? "rgba(255,255,255,0.11)" : "rgba(255,255,255,0.035)",
                  border: "1px solid " + (spFocused ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.05)"),
                  boxShadow: spFocused ? "0 10px 26px rgba(0,0,0,0.44)" : "0 0 0 rgba(0,0,0,0)",
                  transition: "border-color 140ms ease-out, background-color 140ms ease-out",
                  overflow: "hidden"
                })
              }, spInner));
            }
            var spScroll = scrollIndicator(spW - 24, spListY, spH - spListY - 48, spFirst, spVisible, spRows.length);
            if (spScroll) spPanel.push(spScroll);
            var spOnly = this.prefs && this.prefs.onlyApps;
            if (this.settingsPage === "apps" && Array.isArray(spOnly) && spOnly.length) {
              spPanel.push(label(56, spH - 48, 17,
                "the only-list overrides hidden apps", "#94a3b8", 500));
            }
          }
          layers.push(h("div", { style: {
            position: "absolute", left: "0", top: "0", width: "100%", height: "100%",
            backgroundColor: "rgba(3,5,9,0.86)"
          } }, [
            h("div", { style: box(spX, spY, spW, spH, {
              borderRadius: 40, backgroundColor: "rgba(14,18,26,0.97)",
              border: "1px solid rgba(255,255,255,0.12)",
              boxShadow: "0 32px 80px rgba(0,0,0,0.72)",
              overflow: "hidden"
            }) }, spPanel)
          ]));
        }

        // ---- long-OK app menu: Move / Hide from Home / Delete ----------------
        if (this.appMenu) {
          var menuTitle = this.appMenu.confirm ? "\u0412\u0438\u0434\u0430\u043b\u0438\u0442\u0438 " + this.appMenu.label + "?" : this.appMenu.label;
          var menuRows = [label(48, 40, 36, menuTitle, "#f8fafc", 600, {
            width: 624, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis"
          })];
          var menuChoices = this.appMenuChoices();
          var menuH = 144 + menuChoices.length * 92;
          menuChoices.forEach(function (item, mi) {
            var choice = item.label;
            var picked = vm.appMenuIndex === mi;
            menuRows.push(h("div", {
              attrs: { role: "button", "aria-label": choice, tabindex: picked ? "0" : "-1",
                "data-menu-choice": item.id },
              style: box(32, 116 + mi * 92, 656, 76, {
                borderRadius: 18, paddingLeft: 24, boxSizing: "border-box",
                fontSize: 28, lineHeight: 76, fontWeight: picked ? "600" : "500",
                color: picked ? "#ffffff" : "#b4c1d8",
                backgroundColor: picked ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.04)",
                border: "1px solid " + (picked ? "rgba(255,255,255,0.55)" : "rgba(255,255,255,0.08)")
              }),
              on: { click: function () { vm.appMenuIndex = mi; vm.chooseAppMenu(); } }
            }, [choice]));
          });
          layers.push(h("div", {
            attrs: { role: "dialog", "aria-modal": "true", "aria-label": this.appMenu.label },
            style: {
              position: "absolute", left: "0", top: "0", width: "100%", height: "100%",
              backgroundColor: "rgba(3,5,9,0.62)"
            }
          }, [
            h("div", { style: box(600, 544 - menuH / 2, 720, menuH, {
              borderRadius: 32, backgroundColor: "rgba(14,18,26,0.97)",
              border: "1px solid rgba(255,255,255,0.12)",
              boxShadow: "0 32px 80px rgba(0,0,0,0.72)", overflow: "hidden"
            }) }, menuRows)
          ]));
        }

        return h("div", {
          attrs: { id: "alvidaa-native" },
          style: {
            position: "absolute", left: "0", top: "0", width: "100%", height: "100%",
            overflow: "hidden", backgroundColor: nativeOn ? "transparent" : "#07080c",
            color: "#f8fafc",
            fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
          }
        }, layers);
      }
    };
  }

  root.AlvidaaNativeHome = create;
  // native-entry.js picks the variant from here. One component per build.
  root.AlvidaaNativeComponent = create;
}(typeof self !== "undefined" ? self : this));
