// three.js stage: lazy, paused off screen, camera tweening, orbit, picking, scroll progress.
const THREE_URL = "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js";
export const reducedMotion = () =>
  document.documentElement.dataset.motion === "off" || matchMedia("(prefers-reduced-motion: reduce)").matches;

function webglOk() {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

export function createStage(el, build, opts = {}) {
  const ctl = { flyTo() {}, refresh() {}, dispose() {}, snapshot: () => false, api: null };
  el.classList.add("stage");
  const note = Object.assign(document.createElement("p"), { className: "stage-note", textContent: "Preparing 3D view" });
  el.append(note);
  if (!webglOk()) {
    el.classList.add("no-webgl");
    note.textContent = opts.fallback || "This device cannot show 3D. All figures are listed on the page.";
    return ctl;
  }
  let started = false, visible = false, disposed = false, pendingFly = null;
  const io = new IntersectionObserver(
    ([entry]) => {
      visible = entry.isIntersecting;
      if (visible && !started) {
        started = true;
        start().catch((e) => {
          console.warn(e);
          note.textContent = "The 3D view could not be loaded.";
          el.classList.add("no-webgl");
        });
      }
    },
    { rootMargin: "100px" }
  );
  io.observe(el);
  ctl.dispose = () => {
    disposed = true;
    io.disconnect();
  };
  ctl.flyTo = (v) => (pendingFly = v);

  async function start() {
    const THREE = await import(THREE_URL);
    if (disposed) return;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = opts.exposure ?? 1.05;
    renderer.shadowMap.enabled = !!opts.shadows;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const canvas = renderer.domElement;
    if (!opts.background) {
      canvas.tabIndex = 0;
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", (opts.label || "3D view") + ". Arrow keys rotate, plus and minus zoom.");
    } else canvas.setAttribute("aria-hidden", "true");
    el.prepend(canvas);
    const tip = Object.assign(document.createElement("div"), { className: "stage-tip", hidden: true });
    el.append(tip);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(opts.fov || 34, 1, 0.1, 500);
    const view = { yaw: opts.yaw ?? 0.6, pitch: opts.pitch ?? 0.55, dist: opts.dist ?? 16, tx: 0, ty: 0, tz: 0 };
    [view.tx, view.ty, view.tz] = opts.target || [0, 0, 0];
    scene.add(new THREE.HemisphereLight(0xffffff, opts.ground ?? 0x3a3a40, opts.ambient ?? 1.4));
    const sun = new THREE.DirectionalLight(0xfff3e2, opts.sun ?? 2.4);
    sun.position.set(7, 12, 5);
    if (opts.shadows) {
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, far: 50 });
      sun.shadow.bias = -0.0004;
      sun.shadow.normalBias = 0.03;
      sun.shadow.radius = 4;
    }
    scene.add(sun);
    const rim = new THREE.DirectionalLight(opts.rim ?? 0x9fc4ff, 0.9);
    rim.position.set(-8, 5, -6);
    scene.add(rim);

    let dirty = true;
    const api = build(THREE, scene, camera, { invalidate: () => (dirty = true), el }) || {};
    ctl.api = api;
    ctl.refresh = () => (dirty = true);
    // camera tween
    let tween = null;
    ctl.flyTo = (to, ms = 1100) => {
      const from = { ...view }, goal = { ...view, ...to };
      if (to.target) [goal.tx, goal.ty, goal.tz] = to.target;
      if (reducedMotion()) {
        Object.assign(view, goal);
        dirty = true;
        return;
      }
      tween = { from, goal, t: 0, ms };
    };
    if (pendingFly) ctl.flyTo(pendingFly);

    const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
    let drag = null, touched = false, moved = 0;
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const resize = () => {
      const w = el.clientWidth, h = el.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      dirty = true;
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    const hitAt = (e) => {
      if (!api.pickables) return null;
      const r = canvas.getBoundingClientRect();
      mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(mouse, camera);
      return ray.intersectObjects(api.pickables(), false)[0] || null;
    };
    const hover = (e) => {
      const hit = hitAt(e), text = hit && api.describe ? api.describe(hit) : null;
      api.hover?.(hit);
      tip.hidden = !text;
      canvas.style.cursor = hit && api.click ? "pointer" : "";
      if (text) {
        const r = canvas.getBoundingClientRect();
        tip.textContent = text;
        tip.style.left = clamp(e.clientX - r.left + 14, 8, Math.max(8, r.width - tip.offsetWidth - 8)) + "px";
        tip.style.top = clamp(e.clientY - r.top + 14, 8, Math.max(8, r.height - tip.offsetHeight - 8)) + "px";
      }
      dirty = true;
    };
    const rotate = (dx, dy) => {
      touched = true;
      tween = null;
      view.yaw -= dx;
      view.pitch = clamp(view.pitch + dy, opts.minPitch ?? 0.06, 1.45);
      dirty = true;
    };
    const zoom = (f) => {
      view.dist = clamp(view.dist * f, (opts.dist ?? 16) * 0.4, (opts.dist ?? 16) * 1.9);
      dirty = true;
    };
    if (!opts.background) {
      canvas.addEventListener("pointerdown", (e) => {
        drag = { x: e.clientX, y: e.clientY };
        moved = 0;
        canvas.setPointerCapture(e.pointerId);
        hover(e);
      });
      canvas.addEventListener("pointermove", (e) => {
        if (!drag) return hover(e);
        moved += Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y);
        rotate((e.clientX - drag.x) * 0.008, (e.clientY - drag.y) * 0.006);
        drag = { x: e.clientX, y: e.clientY };
      });
      canvas.addEventListener("pointerup", (e) => {
        if (drag && moved < 6 && api.click) {
          const hit = hitAt(e);
          if (hit) api.click(hit);
          dirty = true;
        }
        drag = null;
      });
      canvas.addEventListener("pointercancel", () => (drag = null));
      canvas.addEventListener("pointerleave", () => {
        tip.hidden = true;
        api.hover?.(null);
        dirty = true;
      });
      canvas.addEventListener("keydown", (e) => {
        const k = { ArrowLeft: [-0.15, 0], ArrowRight: [0.15, 0], ArrowUp: [0, 0.1], ArrowDown: [0, -0.1] }[e.key];
        if (k) rotate(...k);
        else if (e.key === "+" || e.key === "=") zoom(0.88);
        else if (e.key === "-") zoom(1.14);
        else return;
        e.preventDefault();
      });
      const zooms = document.createElement("div");
      zooms.className = "stage-zoom";
      for (const [label, f, name] of [["+", 0.85, "Zoom in"], ["−", 1.18, "Zoom out"]]) {
        const b = Object.assign(document.createElement("button"), { textContent: label, type: "button" });
        b.setAttribute("aria-label", name);
        b.onclick = () => zoom(f);
        zooms.append(b);
      }
      el.append(zooms);
    }

    el.classList.add("ready");
    let last = performance.now(), intro = reducedMotion() ? 1 : 0, elapsed = 0;
    const place = () => {
      const narrow = Math.max(1, (opts.fit || 1.3) / camera.aspect);
      const ease = 1 - Math.pow(1 - intro, 3);
      const d = view.dist * narrow * (1 + (1 - ease) * 0.45), yaw = view.yaw - (1 - ease) * 0.7;
      camera.position.set(
        view.tx + d * Math.cos(view.pitch) * Math.sin(yaw),
        view.ty + d * Math.sin(view.pitch),
        view.tz + d * Math.cos(view.pitch) * Math.cos(yaw)
      );
      camera.lookAt(view.tx, view.ty, view.tz);
      if (opts.shift && el.clientWidth > 860)
        camera.setViewOffset(el.clientWidth, el.clientHeight, -el.clientWidth * opts.shift, 0, el.clientWidth, el.clientHeight);
      else camera.clearViewOffset();
    };
    // the drawing buffer is cleared after compositing, so render and read it in the same task
    ctl.snapshot = (done) => {
      scene.background = new THREE.Color(opts.backdrop ?? 0x062633);
      place();
      renderer.render(scene, camera);
      canvas.toBlob(done, "image/png");
      scene.background = null;
      dirty = true;
      return true;
    };
    renderer.setAnimationLoop((now) => {
      if (disposed || !el.isConnected) {
        renderer.setAnimationLoop(null);
        ro.disconnect();
        io.disconnect();
        scene.traverse((o) => {
          o.geometry?.dispose();
          [].concat(o.material || []).forEach((m) => (m.map?.dispose(), m.roughnessMap?.dispose(), m.dispose()));
        });
        renderer.dispose();
        renderer.forceContextLoss();
        return;
      }
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!visible || document.hidden) return;
      elapsed += dt;
      const still = reducedMotion();
      if (intro < 1) {
        intro = Math.min(1, intro + dt / 1.6);
        dirty = true;
      }
      if (tween) {
        tween.t = Math.min(1, tween.t + (dt * 1000) / tween.ms);
        const k = tween.t < 0.5 ? 4 * tween.t ** 3 : 1 - Math.pow(-2 * tween.t + 2, 3) / 2;
        for (const key in view) view[key] = tween.from[key] + (tween.goal[key] - tween.from[key]) * k;
        if (tween.t === 1) tween = null;
        dirty = true;
      } else if (!still && !drag && opts.spin && !touched) {
        view.yaw += dt * opts.spin;
        dirty = true;
      }
      if (api.tick?.(dt, elapsed, still, view)) dirty = true;
      if (!dirty) return;
      dirty = false;
      place();
      renderer.render(scene, camera);
    });
  }
  return ctl;
}
