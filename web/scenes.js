import { createStage } from "./scene.js";
import { paint, position, place, CLASSES } from "./data.js";

const rise = (t) => 1 - Math.pow(1 - t, 3);

// A solid block of real terrain (Copernicus DEM) with a satellite-derived layer draped over it.
export function terrainStage(el, area, layer, { exaggeration = 6, onProbe, pins = [], ...opts } = {}) {
  let api = {}, want = { area, layer, pins }; // calls made before the lazy stage exists are kept
  const ctl = createStage(el, (THREE, scene, camera, host) => {
    const group = new THREE.Group();
    scene.add(group);
    const canvas = document.createElement("canvas"), from = document.createElement("canvas"), to = document.createElement("canvas");
    let texture, mesh, skirt, current = want.area, currentLayer = want.layer, exag = exaggeration, W = 10, D = 10, grow = 0, fade = 1;
    const marks = new THREE.Group();
    group.add(marks);
    const unit = () => (W / (current.widthKm * 1000)) * exag;
    const heightAt = (i) => Math.max(0, current.metres[i] - current.elevation[0]) * unit();
    const spot = (i) => new THREE.Vector3(-W / 2 + (((i % current.n) + 0.5) / current.n) * W, heightAt(i), -D / 2 + ((Math.floor(i / current.n) + 0.5) / current.n) * D);
    function build() {
      group.remove(mesh, skirt);
      mesh?.geometry.dispose();
      skirt?.geometry.dispose();
      const scale = 12 / Math.max(current.widthKm, current.heightKm);
      W = current.widthKm * scale;
      D = current.heightKm * scale;
      const n = current.n, geo = new THREE.PlaneGeometry(W, D, n - 1, n - 1);
      geo.rotateX(-Math.PI / 2);
      const p = geo.attributes.position;
      for (let i = 0; i < p.count; i++) p.setY(i, heightAt(i));
      geo.computeVertexNormals();
      mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: texture, roughness: 0.92, metalness: 0 }));
      mesh.castShadow = mesh.receiveShadow = true;
      // side walls following the edge profile
      const edge = [];
      for (let x = 0; x < n; x++) edge.push(x);
      for (let y = 1; y < n; y++) edge.push(y * n + n - 1);
      for (let x = n - 2; x >= 0; x--) edge.push((n - 1) * n + x);
      for (let y = n - 2; y >= 0; y--) edge.push(y * n);
      const verts = [];
      for (let k = 0; k < edge.length - 1; k++) {
        const a = edge[k], b = edge[k + 1];
        const ax = p.getX(a), ay = p.getY(a), az = p.getZ(a), bx = p.getX(b), by = p.getY(b), bz = p.getZ(b);
        verts.push(ax, ay, az, ax, -0.6, az, bx, by, bz, bx, by, bz, ax, -0.6, az, bx, -0.6, bz);
      }
      const side = new THREE.BufferGeometry();
      side.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
      side.computeVertexNormals();
      skirt = new THREE.Mesh(side, new THREE.MeshStandardMaterial({ color: 0x4a3b2c, roughness: 1, side: THREE.DoubleSide }));
      group.add(mesh, skirt);
      dropPins();
    }
    let pinList = want.pins;
    function dropPins() {
      marks.clear();
      for (const i of pinList) {
        const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.8, 8), new THREE.MeshStandardMaterial({ color: 0xffffff }));
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.11, 20, 14), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x55604a }));
        const at = spot(i);
        stem.position.copy(at).y += 0.4;
        head.position.copy(at).y += 0.85;
        marks.add(stem, head);
      }
    }
    const sea = new THREE.Mesh(new THREE.CircleGeometry(80, 96), new THREE.MeshStandardMaterial({ color: 0x17222a, roughness: 0.6 }));
    sea.rotation.x = -Math.PI / 2;
    sea.position.y = -0.62;
    sea.receiveShadow = true;
    scene.add(sea);
    paint(canvas, current, currentLayer);
    texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.magFilter = THREE.NearestFilter;
    texture.anisotropy = 4;
    build();
    api = {
      set(nextArea, nextLayer) {
        const moved = nextArea !== current;
        from.width = from.height = nextArea.n;
        from.getContext("2d").drawImage(canvas, 0, 0, nextArea.n, nextArea.n);
        current = nextArea;
        currentLayer = nextLayer;
        paint(to, current, currentLayer);
        fade = 0;
        if (moved) (pinList = []), (grow = 0), build();
        host.invalidate();
      },
      exaggerate(v) { exag = v; build(); host.invalidate(); },
      pins(list) { pinList = list; dropPins(); host.invalidate(); },
    };
    const indexOf = (hit) => {
      const x = Math.min(current.n - 1, Math.floor(hit.uv.x * current.n)), y = Math.min(current.n - 1, Math.floor((1 - hit.uv.y) * current.n));
      return y * current.n + x;
    };
    return {
      pickables: () => [mesh],
      describe: (hit) => {
        const i = indexOf(hit);
        const lines = Object.entries(current.years).map(([y, v]) => `${y}: ${Number.isNaN(v.grid[i]) ? "cloud" : v.grid[i].toFixed(2)}`);
        return `${place(position(current, i))}\n${Math.round(current.metres[i])} m\nNDVI ${lines.join("  ")}`;
      },
      click: onProbe && ((hit) => onProbe(indexOf(hit))),
      tick: (dt, elapsed, still) => {
        let busy = false;
        if (grow < 1) {
          grow = still ? 1 : Math.min(1, grow + dt / 1.4);
          group.scale.y = 0.02 + 0.98 * rise(grow);
          busy = true;
        }
        if (fade < 1) {
          fade = still ? 1 : Math.min(1, fade + dt / 0.7);
          const g = canvas.getContext("2d");
          g.drawImage(from, 0, 0);
          g.globalAlpha = fade;
          g.drawImage(to, 0, 0);
          g.globalAlpha = 1;
          texture.needsUpdate = true;
          busy = true;
        }
        return busy;
      },
    };
  }, { dist: 19, pitch: 0.72, yaw: -0.35, fit: 1.45, target: [0, 0, 0], shadows: true, rim: 0xffe2bd, label: `Terrain of ${area.name} with satellite vegetation layer`, ...opts });
  ctl.show = (a, l) => ((want = { ...want, area: a, layer: l }), api.set?.(a, l));
  ctl.exaggerate = (v) => api.exaggerate?.(v);
  ctl.setPins = (p) => ((want.pins = p), api.pins?.(p));
  return ctl;
}
export const legendItems = (items) => items.map((c) => ({ name: c.name, css: `rgb(${c.color.join(",")})` }));
export { CLASSES };
