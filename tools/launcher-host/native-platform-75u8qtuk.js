/* Native VIDAA data adapter for 75U8QTUK / V0000.09.60I.Q0813.
 *
 * Contracts are source-verified against the private vendor copies in
 * firmware/75u8qtuk/ (launcher app.js chunks + operationui app-service and
 * systemui 861.js/sdk.js). They differ from the 55A7KAU adapter:
 *   - apps come from getAppList({sceneCode:"launcher"}), not getCurrentShowApps
 *   - storeType is the app record's storeType/openMode, not a separate service
 *   - settings opens with open("settings") and no vk argument
 *   - app launch goes through sdk.apc.start (=== the stock MP) with
 *     CMDMETHOD.LAUNCHER_RECOMMEND ("52") and typeCode "600002"
 *
 * APC still owns parental PIN, EULA and hotel-mode checks. getAppInfo with
 * checkRange:1 is an extra availability gate, never a bypass.
 */
(function (root) {
  "use strict";
  function createNativePlatform(sdk, onUpdate) {
    var events = [
      "o2n://sdk/init-finished",
      "o2n://app-service/all-apps-changed",
      "o2n://all-inputs/inputs-data-changed",
      "o2n://sdk/str-resuming"
    ];
    var delays = [250, 500, 1000, 2000, 4000, 8000];
    var apps = [], sources = [], running = false, reading = false, timer = null, attempt = 0;

    function readList(module, key, argument) {
      var response = sdk.me.req(module).getData(key, argument);
      var value = response && response.result;
      if (!Array.isArray(value)) {
        throw new Error(module + "." + key + " \u043d\u0435 \u043f\u043e\u0432\u0435\u0440\u043d\u0443\u0432 \u0441\u043f\u0438\u0441\u043e\u043a");
      }
      return value.slice();
    }
    function cancelTimer() {
      clearTimeout(timer);
      timer = null;
    }
    function refresh() {
      if (!running) return;
      cancelTimer();
      var errors = [];
      reading = true;
      // Keep the last good list on a failed read, but accept a successful empty
      // list. One failed service must not hide the other.
      try { apps = readList("app-service", "getAppList", { sceneCode: "launcher" }); }
      catch (error) { errors.push("\u0417\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043a\u0438: " + error.message); }
      try { sources = readList("all-inputs", "getAllInputsData"); }
      catch (error) { errors.push("\u0412\u0445\u043e\u0434\u0438: " + error.message); }
      reading = false;
      var waiting = errors.length > 0 || apps.length === 0 || sources.length === 0;
      var retrying = waiting && attempt < delays.length;
      if (retrying) timer = setTimeout(refresh, delays[attempt++]);
      try {
        onUpdate({ apps: apps.slice(), sources: sources.slice(), errors: errors,
          waiting: waiting, retrying: retrying });
      } catch (_) { /* a consumer throw must not leave `reading` stuck */ }
    }
    function changed() {
      if (!running || reading) return;
      // Coalesce notifications. Ignore synchronous notifications caused by our
      // own reads: otherwise lazy initialization can reset the retry budget.
      attempt = 0;
      cancelTimer();
      timer = setTimeout(refresh, 0);
    }
    function stop() {
      if (!running) return;
      running = false;
      cancelTimer();
      events.forEach(function (event) { sdk.message.off(event, changed); });
    }
    function command(name, fallback) {
      var cm = sdk.apc && sdk.apc.CMDMETHOD;
      return (cm && cm[name]) || fallback;
    }
    function has(object, key) {
      return Object.prototype.hasOwnProperty.call(object, key);
    }
    function pick(primary, secondary, key, fallback) {
      if (primary && has(primary, key) && primary[key] != null) return primary[key];
      if (secondary && has(secondary, key) && secondary[key] != null) return secondary[key];
      return fallback;
    }
    return {
      start: function () {
        if (running) return;
        running = true;
        attempt = 0;
        try {
          events.forEach(function (event) { sdk.message.on(event, changed); });
          refresh();
        } catch (error) { stop(); throw error; }
      },
      stop: stop,
      refresh: changed,
      openSettings: function () {
        return sdk.me.req("setting").open("settings");
      },
      launchApp: function (appId) {
        var item = apps.filter(function (app) {
          return app && String(app.appId) === String(appId);
        })[0];
        if (!item) throw new Error("\u0426\u044c\u043e\u0433\u043e \u0437\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043a\u0443 \u043d\u0435\u043c\u0430\u0454 \u0432 \u0441\u043f\u0438\u0441\u043a\u0443 \u0442\u0435\u043b\u0435\u0432\u0456\u0437\u043e\u0440\u0430");
        // Same availability/detail query the stock launcher uses (1aWR.xi).
        var response = sdk.me.req("app-service").getData("getAppInfo",
          { appId: String(appId), url: "", checkRange: 1 });
        var info = response && response.result;
        if (!info) throw new Error("\u0417\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043e\u043a \u043d\u0435\u0434\u043e\u0441\u0442\u0443\u043f\u043d\u0438\u0439 \u0430\u0431\u043e \u0437\u0430\u0431\u043b\u043e\u043a\u043e\u0432\u0430\u043d\u0438\u0439");
        if (typeof info === "object" && info.appId != null &&
            String(info.appId) !== String(appId)) {
          throw new Error("\u0422\u0435\u043b\u0435\u0432\u0456\u0437\u043e\u0440 \u043f\u043e\u0432\u0435\u0440\u043d\u0443\u0432 \u0434\u0430\u043d\u0456 \u0456\u043d\u0448\u043e\u0433\u043e \u0437\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043a\u0443");
        }
        var detail = typeof info === "object" && info ? info : {};
        // Mirrors the stock tileOpenAction/MP.start object shape. No bypass
        // flags: APC performs its own PIN/EULA/hotel checks.
        return sdk.apc.start({
          name: String(pick(detail, item, "appName", "")),
          appId: pick(detail, item, "appId", String(appId)),
          url: String(pick(detail, item, "url", "")),
          storeType: pick(detail, item, "storeType", pick(detail, item, "openMode", 0)),
          startMethod: command("LAUNCHER_RECOMMEND", "52"),
          typeCode: String(pick(detail, item, "typeCode", "600002")),
          rateInfo: ""
        });
      },
      // Uninstall, as the stock launcher's edit mode does (launcher 44.js /
      // 736.js on 65U85LEVS V0000.09.61B.Q0704): app-service removeApp with
      // the app id and url. Only apps the TV marks `remove` can go; the
      // caller asks the owner to confirm first.
      canRemoveApp: function (appId) {
        var item = apps.filter(function (app) {
          return app && String(app.appId) === String(appId);
        })[0];
        var flag = item && item.remove;
        return flag === true || flag === 1 || flag === "1" || flag === "true";
      },
      removeApp: function (appId) {
        var item = apps.filter(function (app) {
          return app && String(app.appId) === String(appId);
        })[0];
        if (!item) throw new Error("\u0426\u044c\u043e\u0433\u043e \u0437\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043a\u0443 \u043d\u0435\u043c\u0430\u0454 \u0432 \u0441\u043f\u0438\u0441\u043a\u0443 \u0442\u0435\u043b\u0435\u0432\u0456\u0437\u043e\u0440\u0430");
        if (!this.canRemoveApp(appId)) throw new Error("\u0426\u0435\u0439 \u0437\u0430\u0441\u0442\u043e\u0441\u0443\u043d\u043e\u043a \u043d\u0435 \u043c\u043e\u0436\u043d\u0430 \u0432\u0438\u0434\u0430\u043b\u0438\u0442\u0438");
        return sdk.me.req("app-service").invoke("removeApp",
          { appId: String(item.appId), url: String(item.url || ""), from: "launcher" });
      },
      changeSource: function (sourceId) {
        var validId = (typeof sourceId === "string" && sourceId.trim() !== "") ||
          (typeof sourceId === "number" && isFinite(sourceId));
        if (!validId || !sources.some(function (source) {
          return source && source.sourceId === sourceId;
        })) {
          throw new Error("\u0426\u044c\u043e\u0433\u043e \u0432\u0445\u043e\u0434\u0443 \u043d\u0435\u043c\u0430\u0454 \u0432 \u0441\u043f\u0438\u0441\u043a\u0443 \u0442\u0435\u043b\u0435\u0432\u0456\u0437\u043e\u0440\u0430");
        }
        return sdk.me.req("all-inputs").invoke("changeSourceTo", sourceId, "launcher");
      },
      // Silent looping backdrop video on the firmware's own media player,
      // read from the 65U85LEVS V0000.09.61B.Q0704 stock launcher (51.js,
      // UniversalPlayer) and ads (665.js): switch to the DMP source with a
      // session that does not update the last source, wait until it reports
      // "switched", then media-player-service createPlayer, prepare, start.
      // playMode 769 = OSD_RENDER 256 + VIDEO_ON 1 + SELF_CIRCULATING 512;
      // onEos restarts in case the loop flag is ignored. onState receives
      // "starting", "playing" or "error". Returns { stop }.
      playBackdrop: function (url, onState) {
        var biz = root && root._V_SDK_ && root._V_SDK_.biz;
        var player = null, resId = null, stopped = false, timer = null, waited = 0;
        function report(state) {
          if (stopped) return;
          try { onState(state); } catch (_) { /* a consumer throw must not stop playback */ }
        }
        function halt() {
          stopped = true;
          clearTimeout(timer);
          timer = null;
          if (!player) return;
          try { player.stop({ resId: resId }); } catch (_) {}
          try { player.destroyPlayer(); } catch (_) {}
          player = null;
        }
        function fail() {
          report("error");
          halt();
        }
        function onDmp() {
          try {
            var current = JSON.parse(biz.source.getCurrentAppSource());
            return Boolean(current && current.sourceName === "dmp" && current.sourceStatus === "switched");
          } catch (_) { return false; }
        }
        function prepare() {
          sdk.me.req("media-player-service").invokeAsync("createPlayer",
            { appName: "launcher", streamingAppId: "", isOnlineAds: false })
            .then(function (created) {
              if (stopped) {
                if (created) created.destroyPlayer();
                return;
              }
              if (!created) throw new Error("no player");
              player = created;
              var width = Math.round(root.innerWidth || 1920);
              var height = Math.round(root.innerHeight || 1080);
              return created.prepare({
                url: url, mediaType: "1", isAutoPlay: false, playMode: 769,
                extendParam: { UserAgent: (root.navigator && root.navigator.userAgent) || "" },
                region: "{0,0," + width + "," + height + "}",
                callbacks: {
                  onPrepareDone: function (e) {
                    if (stopped || !player) return;
                    resId = e && e.resId;
                    if (typeof player.setDmpVolume === "function") player.setDmpVolume(0);
                    player.start(0);
                  },
                  onPlaying: function () { report("playing"); },
                  onEos: function () { if (!stopped && player) player.start(0); },
                  error: fail
                }
              });
            })
            .catch(fail);
        }
        function wait() {
          timer = null;
          if (stopped) return;
          if (onDmp()) { prepare(); return; }
          waited += 250;
          if (waited > 5000) { fail(); return; }
          timer = setTimeout(wait, 250);
        }
        report("starting");
        try {
          biz.source.sourceSwitch(["alvidaa_timercontrol_" + Date.now() + "_NotUpdateLastSource",
            String(biz.source.MODELJS_DEFINE.SOURCE_SWITCH_REASON_SWITCH_SOURCE),
            "DMP", "1", JSON.stringify({ force: true })]);
        } catch (_) {
          timer = setTimeout(fail, 0);
          return { stop: halt };
        }
        wait();
        return { stop: halt };
      }
    };
  }
  if (typeof module !== "undefined" && module.exports) module.exports = createNativePlatform;
  else root.AlvidaaNativePlatform = createNativePlatform;
}(typeof self !== "undefined" ? self : this));
