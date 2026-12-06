/**
 * Patches TETR.IO's /js/tetrio.js using structural regex matching so it works
 * across TETR.IO updates even when minified variable names change.
 */

function patchTetrioClient(source, { appearance = null, graphicsPreset = null, videoOverrides: extraVideo = null } = {}) {
  function replaceOne(pattern, replacer, label) {
    const matches = [...source.matchAll(new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g'))];
    if (matches.length !== 1) {
      throw new Error(`TETR.IO patch mismatch for "${label}" (expected 1 match, found ${matches.length})`);
    }
    const m = matches[0];
    const replacement = typeof replacer === 'function' ? replacer(m) : replacer;
    source = source.slice(0, m.index) + replacement + source.slice(m.index + m[0].length);
  }

  // Discover dynamic minified identifiers
  const loginMatch = source.match(/(\w+)\.login\(e\.token,e\.userid,n,!1\)/);
  if (!loginMatch) throw new Error('TETR.IO patch mismatch: login identifier not found');
  const authVar = loginMatch[1];

  const pixiMatch = source.match(/(\w+)=new (\w+)\.Application\(\{width:256,height:256,view:(\w+)\("pixi"\),antialias:"low"!==(\w+)\.video\.graphics/);
  if (!pixiMatch) throw new Error('TETR.IO patch mismatch: main Pixi app not found');
  const [, appVar, pixiNsVar, domFnVar, settingsVar] = pixiMatch;

  const fgMatch = source.match(/(\w+)=new \w+\.Application\(\{width:256,height:256,view:\w+\("pixi-fg"\)/);
  const fgVar = fgMatch ? fgMatch[1] : 'null';

  const audioMatch = source.match(/\b(\w+)=\(\(\)=>\{const e=new AudioContext/);
  if (!audioMatch) throw new Error('TETR.IO patch mismatch: audio manager not found');
  const audioVar = audioMatch[1];

  const soloMatch = source.match(/window\.DEVHOOK_LOAD_REPLAY_RAW=e=>\{(\w+)\.loadReplay\(/);
  if (!soloMatch) throw new Error('TETR.IO patch mismatch: solo replay controller not found');
  const soloVar = soloMatch[1];

  const multiplexMatch = source.match(/(\w+)\.ENTERMIDGAME_LOCKED=!1/);
  const multiplexVar = multiplexMatch ? multiplexMatch[1] : null;

  const preloadMatch = source.match(/(\w+)\.finish\(\)\);const \w+=\w+\.shift\(\)/);
  if (!preloadMatch) throw new Error('TETR.IO patch mismatch: preload controller not found');
  const preloadVar = preloadMatch[1];

  const trMatch = source.match(/(\w+)\.Zenith=class extends \1/);
  const trVar = trMatch ? trMatch[1] : null;
  const profileMatch = source.match(/function (\w+)\(e\)\{const t=document\.createElement\("div"\);t\.classList\.add\("oob_modal"\),t\.classList\.add\("tetra_modal"\)/);
  const profileVar = profileMatch ? profileMatch[1] : null;

  // 1. Offline anonymous entry bypass
  replaceOne(
    new RegExp(`${domFnVar}\\("entry_button"\\)\\.addEventListener\\("click",\\(function\\(e\\)\\{let t=`),
    `${domFnVar}("entry_button").addEventListener("click",(window.__offlineEntryBound=true,function(e){if(window.__offlineMode){${authVar}.login("offline","000000000000000000000000","offline-replay",!1);document.body.classList.add("anon");${domFnVar}("entry_form").classList.add("hidden");${preloadVar}.finish();return}let t=`,
    'entry_button'
  );

  // 2. Expose WebAudio context on audio manager
  replaceOne(
    /const s=\{get id\(\)\{return n\.id\},get state\(\)/,
    'const s={get _ctx(){return n},get id(){return n.id},get state()',
    'audio_ctx_getter'
  );

  // 3. Capture Pixi namespace
  replaceOne(
    new RegExp(`${appVar}=new ${pixiNsVar}\\.Application\\(\\{width:256,height:256,view:${domFnVar}\\("pixi"\\)`),
    `window.__nativePixi=${pixiNsVar},${appVar}=new ${pixiNsVar}.Application({width:256,height:256,view:${domFnVar}("pixi")`,
    'pixi_app'
  );

  // 4. Expose internal engine objects on window.__native
  const gamesGetter = multiplexVar ? `(${multiplexVar}?.games||[])` : '[]';
  replaceOne(
    /window\.DEVHOOK_LOAD_REPLAY_RAW=e=>/,
    `window.__native={get games(){return ${gamesGetter}},get soloReplay(){return ${soloVar}},get app(){return ${appVar}},get foreground(){return ${fgVar}},get pixi(){return window.__nativePixi},get settings(){return ${settingsVar}},get audio(){return ${audioVar}},openProfile:${profileVar || 'null'}};window.DEVHOOK_LOAD_REPLAY_RAW=e=>`,
    'native_hook'
  );

  // 5. Fix countdown opening slide position in replay mode
  replaceOne(
    /case"slow":(\w+)\.animate\(this\.self\.hm\.H\.holder,\{0:\{"pivot\.y":(\w+)\((\w+)\.x\*this\.H\+1600\)\},1:\{"pivot\.y":\2\(\3\.x\*this\.Hh\)\}\},\.5,a\(\.06,\.18,\.42,1\.16\)\);break;/,
    (m) => {
      const [, animVar, scaleFn, constVar] = m;
      return `case "slow": {
        const holder = this.self.hm.H.holder;
        const startPivot = ${scaleFn}(${constVar}.x * this.H + 1600);
        if (this.options.display_replay) holder.pivot.y = startPivot;
        ${animVar}.animate(holder, {0: {"pivot.y": startPivot}, 1: {"pivot.y": ${scaleFn}(${constVar}.x * this.Hh)}}, .5, a(.06, .18, .42, 1.16));
        break;
      }`;
    },
    'slow_countdown_slide'
  );

  // 6. Capture SFX events for deterministic offline audio mixing
  replaceOne(
    new RegExp(`if\\(a<=0\\)return null;const r=e\\.createBufferSource\\(\\);r\\.buffer=b;`),
    `if(a<=0)return null;if(window.__offlineSfx){const q={buffer:b,offset:o.offset,length:o.len,gain:a,pan:"minimal"!==${settingsVar}.video.graphics?s:0,rate:"minimal"!==${settingsVar}.video.graphics?i:1,time:e.currentTime,stop:Infinity};window.__offlineSfx.push(q);const token={};C.set(token,{stop:(t=0)=>{q.stop=Math.min(q.stop,t||e.currentTime)}});return token}const r=e.createBufferSource();r.buffer=b;`,
    'sfx_hook'
  );

  // 7. Expose AudioContext & track BGM async jobs + decoded cache
  replaceOne(
    /BgmKill:h,BgmFadeOut:_/,
    '_context:e,BgmKill:h,BgmFadeOut:_',
    'bgm_kill_context'
  );
  replaceOne(
    /async function p\(t,l,p\)\{if\(o===t\)return;/,
    'function p(...args){const task=__offlinePlayBgm(...args),jobs=window.__offlineBgmJobs??=new Set;jobs.add(task);task.then(()=>jobs.delete(task),()=>jobs.delete(task));return task}async function __offlinePlayBgm(t,l,p){if(o===t)return;',
    'bgm_play_wrap'
  );
  replaceOne(
    /if\(wa\[t\]\.type===va\.DYNAMIC\)return void async function\(t,s\)/,
    'if(wa[t].type===va.DYNAMIC)return await async function(t,s)',
    'bgm_dyn_await'
  );
  replaceOne(
    /await d\(t\);const u=await e\.decodeAudioData\(s\.get\(t\)\.slice\(0\)\);/,
    'await d(t);const u=window.__offlineDecodedBgm?.get(t)??await e.decodeAudioData(s.get(t).slice(0));',
    'bgm_decode_cache'
  );
  replaceOne(
    /BgmLoadFile:d,BgmSetVolume:/,
    'BgmLoadFile:d,BgmPreloadDecoded:async t=>{await d(t);const buffers=window.__offlineDecodedBgm??=new Map;if(!buffers.has(t))buffers.set(t,await e.decodeAudioData(s.get(t).slice(0)))},BgmSetVolume:',
    'bgm_preload'
  );

  // 8. Disable online multiplayer server connection
  replaceOne(
    /document\.body\.classList\.contains\("banstatus_restrict"\)\|\|(\w+)\.connect\(\)/,
    'document.body.classList.contains("banstatus_restrict")||void 0',
    'disable_ws_connect'
  );

  // 9. Apply optional video config / graphics preset
  const videoOverrides = { ...(appearance?.video || {}), ...(extraVideo || {}) };
  if (graphicsPreset) {
    videoOverrides.graphics = graphicsPreset;
  }
  if (Object.keys(videoOverrides).length > 0) {
    replaceOne(
      /function (\w+)\(\)\{const e=localStorage\.getItem\("userConfig"\);/,
      (m) => {
        const fnName = m[1];
        return `function ${fnName}(){__offlineLoadConfig();Object.assign(${settingsVar}.video,${JSON.stringify(videoOverrides)});}function __offlineLoadConfig(){const e=localStorage.getItem("userConfig");`;
      },
      'userConfig_override'
    );
  }

  // 10. Apply connected skins if provided by .tpse
  const hasConnectedMinos = Boolean(appearance?.assets?.['/res/skins/minos/connected.png']);
  const hasConnectedGhost = Boolean(appearance?.assets?.['/res/skins/ghost/connected.png']);
  if (hasConnectedMinos || hasConnectedGhost) {
    replaceOne(
      /window\.DEVHOOK_CONNECTED_SKIN=\(\)=>\{([^}]+)\};/,
      (m) => `${m[0]}window.DEVHOOK_CONNECTED_SKIN();`,
      'connected_skin'
    );
  }

  // 11. Optional 3-2-1 countdown before GO! in replay mode (GO! always plays)
  replaceOne(
    /this\.PlayZoomInto\(\),e\.countdown\)\)\{const t=e\.stride\?e\.mission\?500:0:e\.precountdown;/,
    'this.PlayZoomInto(),(e.countdown||window.__enableReplayCountdown))){const t=e.stride?(e.mission?500:0):(window.__enableReplayCountdown?400:e.precountdown);',
    'countdown_enable'
  );
  replaceOne(
    /for\(let t=e\.countdown_count;t>0;t--\)/,
    'for(let t=(window.__enableReplayCountdown?3:e.countdown_count);t>0;t--)',
    'countdown_count_3'
  );

  // 12. Enable Zenith Tower dynamic background & music from frame 0 when replaying Quick Play 2 (zenith / zenithex)
  if (trVar) {
    const soloStartRe = new RegExp(
      `([a-zA-Z_$][\\w$]*)=new [a-zA-Z_$][\\w$]*\\("replay",\\{replay:\\w+\\}\\),[^;]*\\1\\.on\\("start",\\(function\\(\\)\\{${domFnVar}\\("replaytools"\\)\\.classList\\.remove\\("disabled"\\),${audioVar}\\.BgmPlaySmoothly\\("shiroi-hyoutan"\\);`
    );
    const soloMatchStart = source.match(soloStartRe);
    if (soloMatchStart) {
      const gameVar = soloMatchStart[1];
      replaceOne(
        soloStartRe,
        (m) => {
          const zenithInit =
            `(${gameVar}.__zenithInit={gamemode:e.gamemode,mods:e.replay?.options?.zenith_mods||[]}),` +
            `((e.gamemode==="zenith"||e.gamemode==="zenithex")&&(` +
            `${audioVar}.BgmPlaySmoothlyWithRandom("zenith"),` +
            `${audioVar}.BgmDynSetParam("state",2),` +
            `${audioVar}.BgmDynSetParam("isExpert",e.gamemode==="zenithex"||${gameVar}.__zenithInit.mods.includes("expert")?1:0),` +
            `${audioVar}.BgmDynSetParam("isReverse",${gameVar}.__zenithInit.mods.some(mod=>String(mod).endsWith("_reversed"))?1:0),` +
            `(!${gameVar}.__zenithPres&&(${gameVar}.__zenithPres=new ${trVar}.Zenith({active:[${gameVar}],inactive:[],primary:${gameVar}},{games:{self:${gameVar},spec:null,get:()=>null,set:()=>{},delete:()=>{}},Find:()=>null,SetSpectate:()=>{},SetPresentation:()=>{}}),window.__zenithPres=${gameVar}.__zenithPres,${gameVar}.__zenithPres._panelSoil?.darkover&&(${gameVar}.__zenithPres._panelSoil.darkover.alpha=0)))` +
            `)),` +
            `${gameVar}.on("start",`;
          const zenithStart =
            `;const __zi=${gameVar}.__zenithInit;` +
            `if(__zi&&(__zi.gamemode==="zenith"||__zi.gamemode==="zenithex")){` +
            `${audioVar}.BgmPlaySmoothlyWithRandom("zenith");` +
            `${audioVar}.BgmDynSetParam("state",2);` +
            `}else{${audioVar}.BgmPlaySmoothly("shiroi-hyoutan");}`;
          return m[0]
            .replace(`${gameVar}.on("start",`, zenithInit)
            .replace(`,${audioVar}.BgmPlaySmoothly("shiroi-hyoutan");`, zenithStart);
        },
        'zenith_replay_start'
      );
      const soloEndRe = new RegExp(
        `(${domFnVar}\\("replaytools"\\)\\.classList\\.add\\("disabled"\\),[a-zA-Z_$][\\w$]*\\.setUnsafeTimeout\\(\\(\\(\\)=>\\{[a-zA-Z_$][\\w$]*\\(!0\\),)(${audioVar}\\.BgmPlaySmoothly\\(.*?\\))(,${domFnVar}\\("replay"\\)\\.classList\\.add\\("hidden"\\))`
      );
      replaceOne(
        soloEndRe,
        (m) =>
          `${m[1]}(window.__zenithPres?(${audioVar}.BgmDynSetParam("state",0),(window.__zenithPres.primary=null)):${m[2]})${m[3]}`,
        'zenith_replay_end'
      );
    }
  }

  return source;
}

/**
 * CSS injected into TETR.IO to completely hide the replay tool UI and non-game chrome
 * while keeping DOM state intact for TETR.IO's internal replay controller.
 */
const HIDE_REPLAY_UI_CSS = `
  #replaytools,
  #replaytools *,
  #replaytools_bar,
  #data_replay,
  #exit_replay,
  #replay .keystone,
  .watch_header .keystone,
  .watch_header .exit,
  #watch_header,
  #chat,
  #social_tray,
  #notifications,
  #sig_bar,
  #corner_links,
  .patchnotes,
  .tooltip {
    display: none !important;
    visibility: hidden !important;
    opacity: 0 !important;
    pointer-events: none !important;
  }
`;

module.exports = {
  patchTetrioClient,
  HIDE_REPLAY_UI_CSS,
};
