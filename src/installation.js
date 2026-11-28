import earcut from 'earcut';

export const installationDrawings = 'https://open.alberta.ca/dataset/65d28df1-93c2-484b-92a3-4332b88af32b/resource/dd985c2e-cc1c-4f6a-aedf-a9f37d4789ba/download/tec-typical-signage-drawings-2026.pdf';
export const mountingProfiles = {
  single: { title: 'Single timber post', pages: [['TCS-A4-330', 10]], detail: '100 × 100 mm timber and two Ø10 × 75 mm lag screws with washers.' },
  double: { title: 'Twin timber posts', pages: [['TCS-A4-330', 10], ['TEB 1.81', 41]], detail: '100 × 150 mm timber, Ø13 × 200 mm through bolts and Ø38 mm breakaway holes.' },
  woodExtruded: { title: 'Extruded panel on timber', pages: [['TCS-A4-336A', 13], ['TCS-A4-337A', 15]], detail: '155 × 8 mm mounting plates, alternating J-clips and staggered 457 mm joint hardware.' },
  steel: { title: 'Breakaway steel posts', pages: [['TCS-A4-310', 6], ['TCS-A4-315', 7], ['TCS-A4-325', 9], ['TCS-A4-335A', 11]], detail: 'Wide-flange posts, sloped breakaway plates and bolted connections.' },
  cluster: { title: 'Route marker cluster frame', pages: [['TEB 1.69', 37]], detail: 'Central timber post, two vertical frame members and Ø6.35 mm hardware.' },
  overhead: { title: 'Overhead panel attachments', pages: [['TCS-A4-335A', 11], ['TCS-A4-335B', 12]], detail: 'T-stiffeners, J-clips and slip-arresting bolts. Gantry span and columns are project-specific.' },
};

export const installationMaterials = {
  timber: { name: 'Stained_Timber', hex: '#8c6948' },
  plywood: { name: 'HDO_Plywood', hex: '#97836b' },
  steel: { name: 'Galvanized_Steel', hex: '#929fa6' },
  hardware: { name: 'Plated_Fasteners', hex: '#59656f' },
  concrete: { name: 'Concrete_Footing', hex: '#b5b5ac' },
};

export function signSubstrate(sign, state, area) {
  const overhead = state.template === 'diagram' || state.template === 'exitOnly';
  const extruded = overhead || (area > 1 && (sign.width > 2438 || sign.panelHeight > 1219));
  const name = state.substrate || (state.columns ? 'aluminum' : extruded ? 'extruded' : area > 1 ? 'hdo19' : 'aluminum');
  const gauges = { aluminum: 2, hdo13: 12.7, hdo19: 19.05, extruded: 2 };
  return { name, thickness: Number(state.thickness) > 0 ? Number(state.thickness) : gauges[name], area, overhead, cluster: Boolean(state.columns) };
}

export function resolveMount(sign, setting = 'auto') {
  if (!sign.panels.length) return null;
  if (setting !== 'auto' && mountingProfiles[setting]) return setting;
  if (sign.construction.overhead) return 'overhead';
  if (sign.construction.cluster) return 'cluster';
  if (sign.construction.area > 3) return 'steel';
  if (sign.construction.name === 'extruded') return 'woodExtruded';
  return sign.width > 900 || sign.construction.area > 1 ? 'double' : 'single';
}

const rectangle = (x, y, w, h) => [[x,y], [x+w,y], [x+w,y+h], [x,y+h]];
const ring = (x, y, diameter, sides = 18) => Array.from({ length: sides }, (_, i) => {
  const angle = i / sides * Math.PI * 2;
  return [x + Math.cos(angle) * diameter / 2, y + Math.sin(angle) * diameter / 2];
});

function prism(name, material, axis, start, end, outline, holes = []) {
  if (end <= start) return null;
  const profile = [outline, ...holes.map((hole) => [...hole].reverse())];
  const flat = profile.flat();
  const offsets = [];
  let offset = outline.length;
  for (const hole of holes) { offsets.push(offset); offset += hole.length; }
  const position = (u, v, w) => axis === 'z' ? [u,v,w] : axis === 'y' ? [u,w,v] : [w,u,v];
  const vertices = [start, end].flatMap((depth) => flat.map(([u, v]) => position(u, v, depth)));
  const n = flat.length;
  const faces = [];
  const triangles = earcut(flat.flat(), offsets);
  for (let i = 0; i < triangles.length; i += 3) {
    const [a, b, c] = triangles.slice(i, i + 3);
    const [ax, ay] = flat[a], [bx, by] = flat[b], [cx, cy] = flat[c];
    const top = (bx-ax)*(cy-ay) > (by-ay)*(cx-ax) ? [a,b,c] : [a,c,b];
    faces.push(top.map((j) => j + n), [...top].reverse());
  }
  let base = 0;
  for (const contour of profile) {
    for (let i = 0; i < contour.length; i++) {
      const a = base + i, b = base + (i + 1) % contour.length;
      faces.push([a,b,b+n,a+n]);
    }
    base += contour.length;
  }
  if (axis !== 'y') faces.forEach((face) => face.reverse()); // The exporter flips sign-space Y.
  return { name, material, vertices, faces };
}

const box = (name, material, x, y, z, w, h, d) =>
  prism(name, material, 'z', z, z+d, rectangle(x, y, w, h));

function addFastener(parts, name, axis, u, v, face, length, diameter, nut) {
  const washerD = diameter * 2.3;
  const washerT = diameter * .15;
  const headHeight = diameter * .62;
  const push = (label, start, end, shape, holes) => {
    parts.push(prism(name + '_' + label, 'hardware', axis, start, end, shape, holes));
  };
  const washer = (position) => push('washer', position, position + washerT,
    ring(u, v, washerD), [ring(u, v, diameter * 1.08)]);
  push('shank', face - length, face + washerT, ring(u, v, diameter));
  washer(face);
  push('head', face + washerT, face + washerT + headHeight, ring(u, v, diameter * 1.76, 6));
  if (nut) {
    const back = face - length + diameter;
    washer(back);
    push('nut', back - diameter * .74, back, ring(u, v, diameter * 1.77, 6), [ring(u, v, diameter * .94)]);
  }
}

const postSites = (width, count, margin) => Array.from({ length: count }, (_, i) =>
  count === 1 ? width / 2 : margin + (width - 2 * margin) * i / (count - 1));

function timberPost(parts, x, grade, zFace, depth, foundations) {
  const holes = depth === 150 ? [100,460].map((above) => ring(grade - above, zFace - depth / 2, 38)) : [];
  parts.push(prism('Timber_Post', 'timber', 'x', x-50, x+50,
    rectangle(0, zFace - depth, grade + (foundations ? 1500 : 0), depth), holes));
}

function timberMount(parts, sign, grade, count, foundations) {
  for (const x of postSites(sign.width, count, sign.width * .23)) {
    const depth = count === 1 ? 100 : 150;
    timberPost(parts, x, grade, -sign.thickness, depth, foundations);
    for (const y of [sign.height * .19, sign.height * .81]) {
      addFastener(parts, count === 1 ? 'Lag_Screw_M10x75' : 'Through_Bolt_M13x200', 'z', x, y, .2,
        count === 1 ? 75 : 200, count === 1 ? 10 : 13, count > 1);
    }
  }
}

function clusterMount(parts, sign, grade, foundations, panelDepths) {
  const z = -sign.thickness;
  const side = sign.panels.filter(([x,,w]) => Math.abs(x + w/2 - sign.width/2) > sign.width * .08);
  const lower = side.length ? side : sign.panels;
  const railX = [...new Set(lower.map(([x,,w]) => x + w/2))];
  const first = Math.min(...lower.map(([,y]) => y));
  const last = Math.max(...lower.map(([,y,,h]) => y+h));
  const rail = 30, wall = 3;
  for (const x of railX) {
    parts.push(box('Cluster_Vertical_Angle_Flange', 'steel', x-rail/2, first, z-wall, rail, last-first, wall));
    parts.push(box('Cluster_Vertical_Angle_Web', 'steel', x+rail/2-wall, first, z-rail, wall, last-first, rail-wall));
  }
  const left = Math.min(...railX)-rail/2, width = Math.max(...railX)-left+rail/2;
  for (const y of [first+rail/2,last-rail/2]) {
    parts.push(box('Cluster_Horizontal_Angle_Flange', 'steel', left, y-rail/2, z-rail-wall, width, rail, wall));
    parts.push(box('Cluster_Horizontal_Angle_Web', 'steel', left, y+rail/2-wall, z-rail, width, wall, rail));
    addFastener(parts, 'Cluster_To_Post_Stove_Bolt_6.35x152.4', 'z', sign.width/2, y, z-rail, 152.4, 6.35, true);
  }
  timberPost(parts, sign.width/2, grade, z-rail-wall, 100, foundations);
  for (const [index, panel] of sign.panels.entries()) {
    const [x,y,w,h] = panel;
    const center = x+w/2;
    const inset = Math.min(28, h*.18);
    const direct = !lower.includes(panel);
    const offset = direct ? -rail-wall : 0;
    panelDepths[index] = offset;
    for (const at of [y+inset, y+h-inset]) {
      addFastener(parts, direct ? 'Marker_To_Post_Lag_6.35x60' : 'Plaque_To_Frame_Stove_Bolt_6.35x25.4',
        'z', center, at, offset + .2, direct ? 60 : 25.4, 6.35, !direct);
    }
  }
}

// TCS-A4-335B lists symmetric vertical layouts for these nominal panel widths.
const stiffeners = [[2440,800,2],[3050,1200,3],[3660,1400,3],[4270,1200,4],[4880,1220,4],
  [5490,1430,4],[6100,1225,5],[6710,1425,5],[7320,1220,6]];

function centralPanel(sign) {
  return sign.panels.reduce((largest, panel) => panel[2]*panel[3] > largest[2]*largest[3] ? panel : largest);
}

function panelJoints(parts, sign, panel, hardware) {
  const [x,y,w,h] = panel;
  const z = -sign.thickness;
  for (let row = 0; row * 305 < h - 1; row++) {
    const top = y + row*305;
    const height = Math.min(305, y+h-top);
    for (const edge of [top + 4, top + height - 11]) {
      parts.push(box('Extruded_Panel_Return', 'steel', x+6, edge, z-26, Math.max(w-12, 1), 7, 26));
    }
    if (hardware && row) {
      const first = 25 + (row % 2 ? 0 : 228.5);
      const sites = [25, w-25];
      for (let offset = first; offset < w-30; offset += 457) {
        if (!sites.includes(offset)) sites.push(offset);
      }
      for (const at of sites) addFastener(parts, 'Panel_Joint_Bolt_9.525x25.4', 'y', x+at, z-16,
        top+10, 25.4, 9.525, true);
    }
  }
}

function stiffenerMount(parts, sign, panel, sites, plateWidth, plateDepth, material) {
  const [,y,,h] = panel;
  const z = -sign.thickness-26;
  for (const at of sites) {
    parts.push(box(material === 'steel' ? 'T_Stiffener_Flange' : 'Timber_Mounting_Plate_155x8',
      'steel', at-plateWidth/2, y, z-plateDepth, plateWidth, h, plateDepth));
    if (material === 'steel') parts.push(box('T_Stiffener_Web', 'steel', at-4, y, z-plateDepth-70, 8, h, 70));
    for (let row = 0; row * 305 < h; row++) {
      const top = y + row*305;
      const clipY = top + Math.min(18, (y+h-top)/2);
      const side = row % 2 ? 1 : -1;
      const clipX = at + side*(plateWidth/2-10);
      const zFace = z + 12;
      parts.push(box('J_Clip_Foot', 'hardware', clipX-14, clipY-9, z-5, 28, 18, 5));
      parts.push(box('J_Clip_Hook', 'hardware', clipX-14, clipY+4, z-5, 28, 5, 14));
      addFastener(parts, 'J_Clip_Bolt_9.525x50.8', 'z', clipX, clipY, zFace, 50.8, 9.525, true);
    }
  }
  if (material === 'steel') {
    const lastJoint = y + Math.max(0, Math.ceil(h/305)-1)*305;
    for (const px of sites.flatMap((at) => [at-25,at+25])) {
      for (const py of [Math.max(y+18,lastJoint-30), Math.min(y+h-18,lastJoint+30)]) {
        addFastener(parts, 'Slip_Arresting_Bolt_19x38', 'z', px, py, z+13, 38, 19, true);
      }
    }
  }
}

const sectionSizes = {
  light: { depth: 149.9, flange: 100.1, web: 4.3, lip: 5.5, plate: 266.7, thickness: 19.05, bolt: 13, stub: 600 },
  heavy: { depth: 206.8, flange: 133.4, web: 5.8, lip: 8.4, plate: 317.5, thickness: 28.58, bolt: 19, stub: 800 },
};

function wideFlange(parts, name, x, start, end, front, section) {
  const { depth: d, flange: w, web: b, lip: f } = section;
  const l=x-w/2,r=x+w/2,a=x-b/2,c=x+b/2,z=front-d;
  const shape = [[l,z],[r,z],[r,z+f],[c,z+f],[c,front-f],[r,front-f],[r,front],[l,front],
    [l,front-f],[a,front-f],[a,z+f],[l,z+f]];
  parts.push(prism(name, 'steel', 'y', start, end, shape));
}

function breakawayPosts(parts, sign, panel, sites, grade, foundations, size) {
  const section = sectionSizes[size] || sectionSizes.light;
  const front = -sign.thickness-112;
  const centerZ = front - section.depth/2;
  const plateZ = centerZ-76.2;
  const tilt = (part) => {
    part.vertices.forEach((vertex) => { vertex[1] += (vertex[2]-centerZ) / 6; });
    return part;
  };
  for (const x of sites) {
    const base = grade-80;
    wideFlange(parts, size === 'heavy' ? 'Steel_Post_W200x27' : 'Steel_Post_W150x14',
      x, panel[1], base-section.thickness-3, front, section);
    for (const anchorY of [.24,.76].map((fraction) => panel[1]+panel[3]*fraction)) {
      parts.push(box('Post_Hanger_60mm_Angle_Foot', 'steel', x-30, anchorY, front, 60, 6, 60));
      parts.push(box('Post_Hanger_60mm_Angle_Heel', 'steel', x-30, anchorY-54, front, 60, 54, 6));
      addFastener(parts, 'Post_Hanger_Bolt_M13x50', 'z', x, anchorY-23, front+6, 50, 13, true);
    }
    for (const [name,y] of [['Upper',base-section.thickness-3],['Lower',base]]) {
      parts.push(tilt(box(name+'_Breakaway_Base_Plate', 'steel',
        x-section.plate/2, y, plateZ, section.plate, section.thickness, 152.4)));
    }
    for (const offset of [-1,1]) {
      for (const depth of [-44.45,44.45]) {
        const bolts = [];
        addFastener(bolts, 'Breakaway_Base_Bolt', 'y', x+offset*(section.plate/2-23),
          centerZ+depth, base+section.thickness, section.thickness*2+23, section.bolt, true);
        parts.push(...bolts.map(tilt));
      }
    }
    if (foundations) {
      const x0=x-200,z0=centerZ-300,c=50;
      const footing = [[x0+c,z0],[x0+400-c,z0],[x0+400,z0+c],[x0+400,z0+600-c],
        [x0+400-c,z0+600],[x0+c,z0+600],[x0,z0+600-c],[x0,z0+c]];
      parts.push(prism('Concrete_Footing_400x600x1800', 'concrete', 'y', grade, grade+1800, footing));
    }
    wideFlange(parts, 'Breakaway_Embedded_Stub', x, base+section.thickness,
      foundations ? grade+section.stub : grade, front, section);
  }
}

function plywoodFrame(parts, sign, [x,y,w,h]) {
  const z = -sign.thickness;
  const inset = 70;
  for (const top of [y+inset, y+h/2-30, y+h-inset-60]) {
    parts.push(box('Windframe_Angle_Flange_60x6', 'steel', x+inset, top, z-6, w-inset*2, 60, 6));
    parts.push(box('Windframe_Angle_Web_60x6', 'steel', x+inset, top, z-60, w-inset*2, 6, 54));
  }
  for (const left of [x+inset, x+w-inset-60]) {
    parts.push(box('Windframe_Vertical_Flange', 'steel', left, y+inset, z-6, 60, h-inset*2, 6));
    parts.push(box('Windframe_Vertical_Web', 'steel', left, y+inset, z-60, 6, h-inset*2, 54));
  }
}

export function buildInstallation(sign, settings = {}) {
  const panelDepths = [];
  if (!sign.panels.length) return { parts: [], panelDepths };
  const profile = settings.include ? resolveMount(sign, settings.profile) : null;
  const ground = profile && profile !== 'overhead';
  const clearance = Math.max(500, Math.min(5000, Number(settings.clearance) || (profile === 'steel' ? 2200 : 2000)));
  const grade = sign.height + clearance;
  const parts = [];
  const panel = centralPanel(sign);
  const [x,y,w,h] = panel;
  const extruded = sign.construction.name === 'extruded';
  const extrudedMount = extruded || ['woodExtruded','overhead'].includes(profile);
  if (extrudedMount) panelJoints(parts, sign, panel, Boolean(profile));
  if (profile === 'single' || profile === 'double') timberMount(parts, sign, grade, profile === 'single' ? 1 : 2, settings.foundations);
  if (profile === 'cluster') clusterMount(parts, sign, grade, settings.foundations, panelDepths);
  if (profile === 'woodExtruded') {
    const sites = postSites(w, w > 1400 ? 2 : 1, w*.23).map((at) => x+at);
    stiffenerMount(parts, sign, panel, sites, 155, 8, 'timber');
    for (const at of sites) {
      const front=-sign.thickness-34, depth=sites.length > 1 ? 150 : 100;
      timberPost(parts, at, grade, front, depth, settings.foundations);
      for (const py of [y+h*.27,y+h*.78]) addFastener(parts, 'Mounting_Plate_To_Timber', 'z',
        at, py, front+8, depth === 150 ? 200 : 75, depth === 150 ? 13 : 10, depth === 150);
    }
  }
  if (profile === 'steel') {
    const sites = postSites(w, w>5500 ? 3 : 2, w*(w>5500 ? .15 : .20)).map((at) => x+at);
    if (extrudedMount) stiffenerMount(parts, sign, panel, sites, 112, 8, 'steel');
    else plywoodFrame(parts, sign, panel);
    breakawayPosts(parts, sign, panel, sites, grade, settings.foundations, settings.section);
  }
  if (profile === 'overhead') {
    const [width, spacing, count] = stiffeners.reduce((a,b) => Math.abs(a[0]-w)<Math.abs(b[0]-w) ? a : b);
    const sites = Array.from({ length:count }, (_,i) => x+w/2 + (i-(count-1)/2)*spacing*w/width);
    stiffenerMount(parts, sign, panel, sites, 100, 8, 'steel');
    for (const [px,py,pw,ph] of sign.panels.filter((candidate) => candidate !== panel)) {
      for (const widthFraction of [.25,.75]) {
        parts.push(box('Exit_Tab_Backing_Strap', 'steel', px+pw*widthFraction-20, py+ph*.15,
          -sign.thickness-40, 40, ph*.85+125, 5));
      }
    }
  }
  return { parts: parts.filter(Boolean), panelDepths, profile, ground: ground ? grade : null, clearance };
}
