import {
  Box3, Color, DirectionalLight, FrontSide, GridHelper, Group, HemisphereLight, MeshBasicMaterial,
  MeshStandardMaterial, OrthographicCamera, Scene, Vector3, WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { objFiles } from './sign.js';

const views = {
  model: [1, .55, 1.7],
  front: [0, 0, 1],
  rear: [0, 0, -1],
};

export function createViewer(host) {
  const renderer = new WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.domElement.setAttribute('aria-label', 'Interactive 3D sign model');
  renderer.domElement.setAttribute('role', 'img');
  renderer.domElement.tabIndex = 0;
  host.replaceChildren(renderer.domElement);

  const scene = new Scene();
  scene.background = new Color('#e5ebe7');
  scene.add(new HemisphereLight('#f9fcff', '#b0aaa1', 2.2));
  const light = new DirectionalLight('#fff6e9', 2.1);
  light.position.set(-3, 7, 5);
  scene.add(light);
  const fill = new DirectionalLight('#e7efff', 1.2);
  fill.position.set(4, 3, -5);
  scene.add(fill);

  const camera = new OrthographicCamera(-1, 1, 1, -1, .001, 250);
  camera.position.set(2, 1, 4);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.minZoom = .35;
  controls.maxZoom = 8;
  controls.enableDamping = false;
  controls.addEventListener('change', draw);

  const world = new Group();
  scene.add(world);
  const grid = new GridHelper(1, 12, '#a9b9ae', '#c0cbc2');
  scene.add(grid);
  let model;
  let bounds;
  let meterSize = 1;
  let activeView = 'model';

  function draw() {
    renderer.render(scene, camera);
  }

  function frameSize() {
    const aspect = Math.max(host.clientWidth, 1) / Math.max(host.clientHeight, 1);
    const half = meterSize * .57 * Math.max(1, 1 / aspect);
    camera.left = -half * aspect;
    camera.right = half * aspect;
    camera.top = half;
    camera.bottom = -half;
    camera.updateProjectionMatrix();
  }

  function resize() {
    renderer.setSize(Math.max(host.clientWidth, 1), Math.max(host.clientHeight, 1), false);
    frameSize();
    draw();
  }

  const observer = new ResizeObserver(resize);
  observer.observe(host);

  function reset(view = activeView) {
    if (!bounds || bounds.isEmpty()) return;
    activeView = view;
    const direction = new Vector3(...(views[view] || views.model)).normalize();
    const center = bounds.getCenter(new Vector3());
    const size = bounds.getSize(new Vector3());
    meterSize = Math.max(size.x, size.y, size.z, .05) * (view === 'model' ? 1.13 : 1);
    camera.position.copy(center).addScaledVector(direction, meterSize * 3);
    controls.target.copy(center);
    camera.near = meterSize;
    camera.far = meterSize * 5;
    camera.zoom = 1;
    frameSize();
    controls.update();
    draw();
  }

  function clearModel() {
    if (!model) return;
    world.remove(model);
    const materials = new Set();
    model.traverse((node) => {
      node.geometry?.dispose();
      if (node.material) for (const material of [].concat(node.material)) materials.add(material);
    });
    materials.forEach((material) => material.dispose());
  }

  function setSign(sign, settings) {
    const { obj, palette, ground } = objFiles(sign, 'preview', settings);
    const next = new OBJLoader().parse(obj);
    const colors = new Map(Object.entries(palette).map(([key, record]) => [record.name, [key, record.hex]]));
    const renderMaterials = new Map();
    const temporary = new Set();
    function apply(material, overlay) {
      const name = material.name;
      temporary.add(material);
      const cacheKey = overlay ? `${name}_overlay` : name;
      if (!renderMaterials.has(cacheKey)) {
        const [key, color] = colors.get(name) || ['', '#b1b7b7'];
        const metal = ['aluminum', 'steel', 'hardware'].includes(key);
        const shaded = metal || ['timber', 'plywood', 'concrete'].includes(key);
        renderMaterials.set(cacheKey, shaded
          ? new MeshStandardMaterial({ name, color, metalness: metal ? .28 : 0, roughness: metal ? .49 : .9 })
          : new MeshBasicMaterial({ name, color, side: FrontSide, depthWrite: !overlay,
              polygonOffset: overlay, polygonOffsetUnits: -1 }));
      }
      return renderMaterials.get(cacheKey);
    }
    next.traverse((node) => {
      if (!node.isMesh) return;
      const match = /^Face_(\d+)_/.exec(node.name);
      const layer = match ? Number(match[1]) : -1;
      const overlay = layer >= 0 && sign.paths[layer].depth !== 0;
      // Paint the thin artwork in SVG order while retaining depth tests against the structure.
      if (overlay) node.renderOrder = layer + 1;
      const style = (material) => apply(material, overlay);
      node.material = Array.isArray(node.material) ? node.material.map(style) : style(node.material);
    });
    temporary.forEach((material) => material.dispose());
    clearModel();
    model = next;
    world.add(model);
    const previous = bounds;
    bounds = new Box3().setFromObject(model);
    const size = bounds.getSize(new Vector3());
    const gridSize = Math.max(1, Math.ceil(Math.max(size.x,size.y,size.z) * 1.25));
    grid.scale.setScalar(gridSize);
    grid.position.set(0, ground == null ? bounds.min.y-.02 : (sign.height/2-ground)/1000, 0);
    if (!previous || previous.min.distanceTo(bounds.min) > .005 || previous.max.distanceTo(bounds.max) > .005) reset();
    else draw();
  }

  function zoom(amount) {
    camera.zoom = Math.min(controls.maxZoom, Math.max(controls.minZoom, camera.zoom * amount));
    camera.updateProjectionMatrix();
    draw();
  }

  renderer.domElement.addEventListener('keydown', (event) => {
    const angles = { ArrowLeft: .18, ArrowRight: -.18, ArrowUp: 0, ArrowDown: 0 };
    if (!(event.key in angles)) return;
    event.preventDefault();
    const offset = camera.position.clone().sub(controls.target);
    offset.applyAxisAngle(new Vector3(0,1,0), angles[event.key]);
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const right = new Vector3().crossVectors(new Vector3(0,1,0), offset).normalize();
      offset.applyAxisAngle(right, event.key === 'ArrowUp' ? -.15 : .15);
    }
    camera.position.copy(controls.target).add(offset);
    controls.update();
    draw();
  });

  return {
    setSign, reset, zoom, setGrid: (visible) => { grid.visible = visible; draw(); },
    dispose() {
      observer.disconnect();
      controls.dispose();
      clearModel();
      grid.geometry.dispose();
      grid.material.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
