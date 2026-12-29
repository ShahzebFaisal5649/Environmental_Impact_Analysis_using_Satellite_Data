// A block of real terrain (Copernicus DEM) with a Landsat layer draped over it.
// Optional: a satellite pass that turns natural colour into NDVI, and layers lifted apart.
import { createStage, reducedMotion } from "./scene.js";
import { paint, position, place, yearsOf } from "./data.js";
import { indexAt } from "./geo.js";

const TEX = 768, FLOOR = -0.9;

// stretch heights so relief reads without turning steep country into spikes
export function fitExaggeration(area) {
  const relief = area.elevation[1] - area.elevation[0], width = 12 / Math.max(area.widthKm, area.heightKm);
  return Math.max(2, Math.min(6, Math.round(1.2 / Math.max(1e-6, (relief * width) / 1000))));
}
const ease = (t) => 1 - Math.pow(1 - t, 3);

export function terrainStage(el, area, layer, { exaggeration, onProbe, pins = [], shapes = [], scan = false, ...opts } = {}) {
  let api = {}, want = { area, layer, pins, shapes, mark: null }; // calls made before the lazy stage exists are kept
  const ctl = createStage(el, (THREE, scene, camera, host) => {
    const group = new THREE.Group(), marks = new THREE.Group(), vectors = new THREE.Group(), slabs = new THREE.Group();
    group.add(marks, vectors, slabs);
    scene.add(group);
    let { area: current, layer: currentLayer } = want;
    let exag = exaggeration ?? fitExaggeration(current), W = 10, D = 10, grow = 0, fade = 1, mesh, skirt, geometry, cursor;

    const small = document.createElement("canvas");
    const sheet = () => Object.assign(document.createElement("canvas"), { width: TEX, height: TEX });
    const canvas = sheet(), from = sheet(), to = sheet(), base = sheet(), over = sheet(), rough = document.createElement("canvas");
    const draw = (target, a, l) => {
      paint(small, a, l);
      const g = target.getContext("2d");
      g.imageSmoothingEnabled = l.kind === "photo";
      g.drawImage(small, 0, 0, TEX, TEX);
    };
    const tex = (source, colour = true) => {
      const t = new THREE.CanvasTexture(source);
      if (colour) t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      return t;
    };
    const texture = tex(canvas), roughness = tex(rough, false);
    const paintRough = () => {
      rough.width = rough.height = current.n;
      const g = rough.getContext("2d"), img = g.createImageData(current.n, current.n);
      current.water.forEach((w, i) => img.data.set([0, w ? 70 : 242, 0, 255], i * 4));
      g.putImageData(img, 0, 0);
      roughness.needsUpdate = true;
    };

    const unit = () => (W / (current.widthKm * 1000)) * exag;
    const heightAt = (i) => Math.max(0, current.metres[i] - current.elevation[0]) * unit();
    const xz = (i) => [-W / 2 + (((i % current.n) + 0.5) / current.n) * W, -D / 2 + ((Math.floor(i / current.n) + 0.5) / current.n) * D];
    const spot = (i, lift = 0) => {
      const [x, z] = xz(i);
      return new THREE.Vector3(x, heightAt(i) + lift, z);
    };
    const free = (o) => {
      o.traverse((c) => {
        c.geometry?.dispose();
        if (c !== o) c.material?.dispose?.();
      });
      o.clear();
    };

    function walls(p, n) {
      const edge = [];
      for (let x = 0; x < n; x++) edge.push(x);
      for (let y = 1; y < n; y++) edge.push(y * n + n - 1);
      for (let x = n - 2; x >= 0; x--) edge.push((n - 1) * n + x);
      for (let y = n - 2; y >= 0; y--) edge.push(y * n);
      const verts = [], colours = [], colour = new THREE.Color();
      // flat bands of soil and rock below the surface profile
      const bands = [[0, 0.1, 0x4d3a28], [0.1, 0.3, 0x8a6a45], [0.3, 0.52, 0x6e5238], [0.52, 1, 0x57493a]];
      for (let k = 0; k < edge.length - 1; k++) {
        const a = edge[k], b = edge[k + 1];
        const [ax, ay, az, bx, by, bz] = [p.getX(a), p.getY(a), p.getZ(a), p.getX(b), p.getY(b), p.getZ(b)];
        for (const [f0, f1, hex] of bands) {
          const a0 = ay + (FLOOR - ay) * f0, a1 = ay + (FLOOR - ay) * f1, b0 = by + (FLOOR - by) * f0, b1 = by + (FLOOR - by) * f1;
          verts.push(ax, a0, az, ax, a1, az, bx, b0, bz, bx, b0, bz, ax, a1, az, bx, b1, bz);
          colour.set(hex);
          for (let v = 0; v < 6; v++) colours.push(colour.r, colour.g, colour.b);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
      g.computeVertexNormals();
      return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide }));
    }

    function build() {
      for (const m of [mesh, skirt]) if (m) group.remove(m), m.geometry.dispose(), m.material.dispose();
      const scale = 12 / Math.max(current.widthKm, current.heightKm);
      W = current.widthKm * scale;
      D = current.heightKm * scale;
      const n = current.n;
      geometry = new THREE.PlaneGeometry(W, D, n - 1, n - 1);
      geometry.rotateX(-Math.PI / 2);
      const p = geometry.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const [x, z] = xz(i);
        // stretch edge vertices to the full footprint so the walls meet the box
        p.setXYZ(i, i % n === 0 ? -W / 2 : i % n === n - 1 ? W / 2 : x, heightAt(i), i < n ? -D / 2 : i >= n * (n - 1) ? D / 2 : z);
      }
      geometry.computeVertexNormals();
      mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ map: texture, roughnessMap: roughness, roughness: 1, metalness: 0 }));
      mesh.castShadow = mesh.receiveShadow = true;
      skirt = walls(p, n);
      skirt.castShadow = true;
      group.add(mesh, skirt);
      decorate();
      stack();
    }

    function decorate() {
      free(marks);
      free(vectors);
      const coral = new THREE.MeshStandardMaterial({ color: 0xff6f59, roughness: 0.35 });
      const sand = new THREE.MeshStandardMaterial({ color: 0xefe3c2, roughness: 0.5 });
      for (const i of want.pins) {
        const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.7, 8), sand.clone());
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.11, 24, 16), coral.clone());
        stem.position.copy(spot(i, 0.35));
        head.position.copy(spot(i, 0.74));
        stem.castShadow = head.castShadow = true;
        marks.add(stem, head);
      }
      const [w, s, e, north] = current.bbox;
      for (const o of want.shapes) {
        const rings = o.kind === "area" ? o.rings.map((r) => [...r, r[0]]) : [o.coords];
        for (const ring of rings) {
          const points = [];
          for (let k = 0; k < ring.length - 1; k++)
            for (let t = 0; t < 1; t += 1 / 40) {
              const lon = ring[k][0] + (ring[k + 1][0] - ring[k][0]) * t, lat = ring[k][1] + (ring[k + 1][1] - ring[k][1]) * t;
              const i = indexAt(current, lon, lat);
              if (i >= 0) points.push(new THREE.Vector3(((lon - w) / (e - w) - 0.5) * W, heightAt(i) + 0.05, ((north - lat) / (north - s) - 0.5) * D));
            }
          if (points.length < 2) continue;
          const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, false, "catmullrom", 0), points.length * 2, 0.025, 6, false);
          vectors.add(new THREE.Mesh(tube, (o.kind === "area" ? coral : sand).clone()));
        }
      }
      coral.dispose();
      sand.dispose();
      placeCursor();
    }

    function placeCursor() {
      cursor ||= (() => {
        const c = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.42, 20), new THREE.MeshStandardMaterial({ color: 0xff6f59 }));
        c.rotation.x = Math.PI;
        group.add(c);
        return c;
      })();
      const i = want.mark ? indexAt(current, ...want.mark) : -1;
      cursor.visible = i >= 0;
      if (i >= 0) cursor.position.copy(spot(i, 0.3));
    }

    // exploded view: the classed layers lifted above the natural-colour ground
    function stack() {
      slabs.children.forEach((c) => c.material.map.dispose());
      slabs.children.forEach((c) => c.material.dispose());
      slabs.clear();
      if (currentLayer.kind !== "stack") return;
      const { from: a, to: b } = currentLayer;
      [{ kind: "ndvi", year: b }, { kind: "change", from: a, to: b, threshold: 0.1 }].forEach((l, k) => {
        const c = sheet();
        draw(c, current, l);
        const m = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ map: tex(c), roughness: 0.9, side: THREE.DoubleSide }));
        m.userData.lift = (k + 1) * 2.3;
        m.position.y = reducedMotion() ? m.userData.lift : 0;
        m.castShadow = true;
        slabs.add(m);
      });
    }

    // Landsat-like spacecraft on a north to south pass, with its swath on the ground
    const craft = new THREE.Group();
    let swath, line, scanAt = reducedMotion() ? 0.55 : 0, scanDir = 1, hold = 0;
    if (scan) {
      const foil = new THREE.MeshStandardMaterial({ color: 0xe0b45a, emissive: 0x3a2a08, metalness: 0.55, roughness: 0.3 });
      const dark = new THREE.MeshStandardMaterial({ color: 0x1b2430, metalness: 0.5, roughness: 0.45 });
      const cell = new THREE.MeshStandardMaterial({ color: 0x1d3f73, metalness: 0.65, roughness: 0.28 });
      const white = new THREE.MeshStandardMaterial({ color: 0xe9e6dc, roughness: 0.6 });
      const add = (geo, mat, x, y, z, rx = 0, rz = 0) => {
        const m = new THREE.Mesh(geo, mat);
        m.position.set(x, y, z);
        m.rotation.set(rx, 0, rz);
        m.castShadow = true;
        craft.add(m);
        return m;
      };
      add(new THREE.BoxGeometry(0.62, 0.62, 0.95), foil, 0, 0, 0);
      add(new THREE.CylinderGeometry(0.19, 0.22, 0.36, 28), dark, 0, -0.46, 0.18);
      add(new THREE.CylinderGeometry(0.13, 0.13, 0.22, 24), white, 0, -0.4, -0.26);
      add(new THREE.CylinderGeometry(0.028, 0.028, 0.62, 8), white, 0.6, 0.04, 0, 0, Math.PI / 2);
      for (let k = 0; k < 4; k++) {
        add(new THREE.BoxGeometry(0.5, 0.025, 0.82), cell, 1.12 + k * 0.53, 0.04, 0, 0.5);
        add(new THREE.BoxGeometry(0.02, 0.04, 0.84), white, 0.865 + k * 0.53, 0.04, 0, 0.5);
      }
      add(new THREE.SphereGeometry(0.17, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2.6), white, -0.2, 0.44, -0.2);
      craft.scale.setScalar(1.05);
      swath = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: 0xff6f59, transparent: true, opacity: 0.13, side: THREE.DoubleSide, depthWrite: false }));
      swath.geometry.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(9), 3));
      line = new THREE.Mesh(new THREE.BoxGeometry(1, 0.025, 0.045), new THREE.MeshBasicMaterial({ color: 0xff6f59 }));
      scene.add(craft, swath, line);
    }
    const composeScan = () => {
      const g = canvas.getContext("2d");
      g.drawImage(base, 0, 0);
      const h = Math.round(TEX * scanAt);
      if (h) g.drawImage(over, 0, 0, TEX, h, 0, 0, TEX, h);
      texture.needsUpdate = true;
      const z = -D / 2 + D * scanAt, row = Math.min(current.n - 1, Math.floor(scanAt * current.n));
      let top = 0;
      for (let x = 0; x < current.n; x++) top = Math.max(top, heightAt(row * current.n + x));
      const y = top + 0.08, sky = [0, 4.2, z];
      line.position.set(0, y, z);
      line.scale.x = W;
      craft.position.set(...sky);
      const p = swath.geometry.attributes.position;
      p.setXYZ(0, sky[0], sky[1] - 0.45, sky[2]);
      p.setXYZ(1, -W / 2, y, z);
      p.setXYZ(2, W / 2, y, z);
      p.needsUpdate = true;
      swath.geometry.computeBoundingSphere();
    };

    // chart table with a graticule
    const floor = new THREE.Mesh(new THREE.CircleGeometry(400, 96), new THREE.MeshStandardMaterial({ color: 0x0a3646, roughness: 0.82 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = FLOOR - 0.02;
    floor.receiveShadow = true;
    const lines = [];
    for (let v = -30; v <= 30; v += 2) lines.push(v, 0, -30, v, 0, 30, -30, 0, v, 30, 0, v);
    const graticule = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(lines, 3)), new THREE.LineBasicMaterial({ color: 0x2a6274, transparent: true, opacity: 0.55 }));
    graticule.position.y = FLOOR;
    scene.add(floor, graticule);

    const scanLayers = () => {
      draw(base, current, { kind: "photo", year: currentLayer.year });
      draw(over, current, { kind: "ndvi", year: currentLayer.year });
    };
    const textured = () => (currentLayer.kind === "stack" ? { kind: "photo", year: currentLayer.to } : currentLayer);
    paintRough();
    draw(canvas, current, textured());
    build();
    if (scan) scanLayers(), composeScan();

    api = {
      set(nextArea, nextLayer) {
        const moved = nextArea !== current;
        from.getContext("2d").drawImage(canvas, 0, 0);
        current = nextArea;
        currentLayer = nextLayer;
        draw(to, current, textured());
        fade = 0;
        if (moved) (want.pins = []), (want.shapes = []), (grow = 0), (exag = exaggeration ?? fitExaggeration(current)), paintRough(), build();
        else stack();
        host.invalidate();
      },
      exaggerate(v) {
        exag = v;
        build();
        host.invalidate();
      },
      decorate() {
        decorate();
        host.invalidate();
      },
      cursor() {
        placeCursor();
        host.invalidate();
      },
    };
    const indexOf = (hit) => {
      const x = Math.max(0, Math.min(current.n - 1, Math.floor(hit.uv.x * current.n))), y = Math.max(0, Math.min(current.n - 1, Math.floor((1 - hit.uv.y) * current.n)));
      return y * current.n + x;
    };
    return {
      pickables: () => [mesh],
      describe: (hit) => {
        const i = indexOf(hit);
        const values = yearsOf(current).map((y) => `${y}: ${Number.isNaN(current.years[y].grid[i]) ? "cloud" : current.years[y].grid[i].toFixed(2)}`);
        return `${place(position(current, i))}\n${Math.round(current.metres[i])} m\nNDVI ${values.join("  ")}`;
      },
      click: onProbe && ((hit) => onProbe(indexOf(hit))),
      tick: (dt, elapsed, still) => {
        let busy = false;
        if (grow < 1) {
          grow = still ? 1 : Math.min(1, grow + dt / 1.5);
          group.scale.y = 0.02 + 0.98 * ease(grow);
          busy = true;
        }
        for (const m of slabs.children) {
          const goal = m.userData.lift;
          if (Math.abs(m.position.y - goal) > 0.002) (m.position.y += (goal - m.position.y) * Math.min(1, dt * 3)), (busy = true);
        }
        if (scan) {
          if (!still) {
            if (hold > 0) hold -= dt;
            else {
              scanAt = Math.max(0, Math.min(1, scanAt + (scanDir * dt) / 7));
              if (scanAt === 1 || scanAt === 0) (scanDir = -scanDir), (hold = 1.6);
              composeScan();
              busy = true;
            }
          }
          fade = 1;
        } else if (fade < 1) {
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
  }, { dist: 19, pitch: 0.72, yaw: -0.35, fit: 1.45, target: [0, 0, 0], shadows: true, rim: 0xbfe0ea, ground: 0x14333d, label: `Terrain of ${area.name} with a satellite layer`, ...opts });
  ctl.show = (a, l) => ((want = { ...want, area: a, layer: l }), api.set?.(a, l));
  ctl.exaggerate = (v) => api.exaggerate?.(v);
  ctl.setPins = (p) => ((want.pins = p), api.decorate?.());
  ctl.setShapes = (s) => ((want.shapes = s), api.decorate?.());
  ctl.mark = (c) => ((want.mark = c), api.cursor?.());
  return ctl;
}
