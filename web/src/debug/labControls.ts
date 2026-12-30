import { crossingViews, losses, winterViews } from './crossingYard.ts';
import { structureViews } from './sceneryYard.ts';
import { railViews } from './routeYard.ts';
import { yardViews } from './suzzaraYard.ts';
import { fieldViews } from './fieldProps.ts';
import { farmViews } from './farm.ts';
import { createFlightInput } from '../core/input.ts';
import { ADMIN_ENABLED, LAB_URL } from './gate.ts';
import { types, type Experiment } from './labSim.ts';

export function controls(
  world: Experiment[],
  canvas: HTMLCanvasElement,
  focus: () => void,
  sound: (on: boolean) => void,
  retryAssets?: () => void,
  available = (_model: string) => true,
) {
  const panel = document.createElement('section');
  panel.id = 'lab-tools';
  panel.innerHTML = `
    <nav><strong>GAMEPLAY GYM</strong>
    <select aria-label="Focus">${world.map((e) => `<option>${e.name}</option>`).join('')}</select>
    <button data-focus>Center</button><select aria-label="Aircraft"></select>
    <select aria-label="View" hidden></select>
    <select aria-label="Depot state" hidden>
      <option>Intact</option><option>Ruin</option><option>Embers</option><option>Smoke</option><option>Both</option>
    </select>
    <button data-fly>Fly</button><button data-reset>Reset</button><button data-more>Tools</button>
    <button data-hide>Hide</button></nav>
    <aside hidden>
      <button data-suzzara>Suzzara</button>
      <button data-suffolk>Suffolk</button>
      <button data-piave>Piave</button>
      <button data-admin>Back to Admin</button>
      <label>Test speed <select aria-label="Test speed"><option value="0">Pause</option><option value="0.25">¼×</option><option value="0.5">½×</option><option value="1" selected>1×</option><option value="2">2×</option></select></label>
      <label>Sun angle <input type="range" min="10" max="85" value="52"></label>
      <label><input type="checkbox" checked> Shadows</label>
      <label><input type="checkbox"> Sound</label>
      <button data-blast>Destroy convoy</button>
      <button data-retry>Retry assets</button>
      <output data-assets></output>
      <p>Touch · drag to look, stick to move or steer, −/+ for altitude or power. Tap the hidden view to restore controls.</p>
      <p>Drag to look · WASD move · Q/E down/up · Shift fast · wheel zoom</p>
      <p>Fly with arrows · W/S power · A/D yaw · Space guns · B bomb · Esc release · H hide</p>
    </aside>
    <footer><b></b><span></span></footer>
    <div class="lab-touch"><div class="lab-stick"><i></i></div><div class="lab-buttons">
      <button data-key="Space">Gun</button><button data-key="KeyB">Bomb</button>
      <button data-key="KeyQ">−</button><button data-key="KeyE">+</button></div></div>`;
  document.body.append(panel);
  const select = (name: string) => panel.querySelector<HTMLSelectElement>(`select[aria-label="${name}"]`)!;
  const area = select('Focus'), plane = select('Aircraft'), rate = select('Test speed');
  const view = select('View'), depot = select('Depot state');
  const [sun, shadow, audio] = Array.from(panel.querySelectorAll('input')) as [
    HTMLInputElement,
    HTMLInputElement,
    HTMLInputElement,
  ];
  const button = (key: string) => panel.querySelector<HTMLButtonElement>('[data-' + key + ']')!;
  const flyButton = button('fly');
  const tools = panel.querySelector('aside')!;
  const issues = tools.querySelector('output')!;
  const stick = panel.querySelector<HTMLElement>('.lab-stick')!;
  const keys = new Set<string>();
  const input = createFlightInput();
  const ui = {
    current: world[0]!,
    pilot: -1,
    hidden: false,
    tracking: true,
    sun,
    view,
    depot,
    shadow,
    input,
    dx: 0,
    dy: 0,
    zoom: 0,
    horizontal: 0,
    vertical: 0,
    fast: false,
    lift: 0,
    select(e: Experiment) {
      release();
      ui.current = e;
      area.selectedIndex = world.indexOf(e);
      plane.innerHTML = e.state.planes
        .map((a, i) => `<option>${i + 1} · ${types[a.model]}</option>`)
        .join('');
      plane.hidden = flyButton.hidden = !e.state.planes.length;
      checkPilot();
      const views = e.name === 'Crossings' ? Object.keys(crossingViews)
        : e.name === 'Winter rail' ? Object.keys(winterViews)
        : e.name === 'Farm' ? Object.keys(farmViews)
        : e.name === 'Structures' ? Object.keys(structureViews)
        : e.name === 'Rail yard' ? Object.keys(railViews)
        : e.name === 'Convoy' ? ['Convoy', 'Staff car']
        : e.name === 'Suzzara yard' ? Object.keys(yardViews)
        : e.name === 'Field props' ? Object.keys(fieldViews)
        : e.name === 'Pisa tower' ? ['+Z', 'West']
        : e.name === 'Suzzara depot' || e.name === 'Houses' ? ['+Z', '−Z', 'Top'] : [];
      view.hidden = !views.length;
      view.innerHTML = views.map(name => `<option>${name}</option>`).join('');
      depot.hidden = e.name !== 'Suzzara depot';
      button('blast').hidden = e.name !== 'Convoy';
      rate.value = String(e.rate);
      panel.querySelector('footer span')!.textContent = e.detail;
      center();
    },
    sample() {
      checkPilot();
      const axis = (a: string, b: string) => Number(keys.has(a)) - Number(keys.has(b));
      const x = axis('KeyD', 'KeyA'),
        y = axis('KeyW', 'KeyS');
      ui.horizontal = x + stickX;
      ui.vertical = y - stickY;
      ui.lift = axis('KeyE', 'KeyQ');
      ui.fast = keys.has('ShiftLeft') || keys.has('ShiftRight');
      input.roll = axis('ArrowRight', 'ArrowLeft') + stickX;
      input.pitch = axis('ArrowDown', 'ArrowUp') + stickY;
      input.throttleDelta = y + ui.lift;
      input.yaw = x;
      input.fire = keys.has('Space');
      input.bomb = keys.has('KeyB');
    },
    issues,
    status(text: string) {
      const label = panel.querySelector('footer b')!;
      if (label.textContent !== text) label.textContent = text;
    },
  };
  let saved: (typeof ui.current.state.planes)[number] | undefined;
  function release() {
    if (ui.pilot >= 0 && saved) {
      saved.p.propAngle = ui.current.state.planes[ui.pilot]!.p.propAngle;
      ui.current.state.planes[ui.pilot] = saved;
    }
    saved = undefined;
    ui.pilot = -1;
    flyButton.textContent = 'Fly';
    panel.classList.remove('flying');
    plane.disabled = false;
    keys.clear();
  }
  function center() {
    tools.hidden = true;
    ui.tracking = true;
    ui.dx = ui.dy = ui.zoom = 0;
    focus();
  }
  function checkPilot() {
    const aircraft = ui.current.state.planes[plane.selectedIndex];
    const disabled = !!aircraft && !available(aircraft.model);
    if (flyButton.disabled !== disabled) flyButton.disabled = disabled;
  }
  plane.onchange = checkPilot;
  function fly() {
    if (ui.pilot >= 0) release();
    else {
      const a = ui.current.state.planes[plane.selectedIndex];
      if (!a) return;
      if (a.p.isDead) ui.current.reset();
      ui.pilot = plane.selectedIndex;
      saved = structuredClone(ui.current.state.planes[ui.pilot]!);
      const pilot = ui.current.state.planes[ui.pilot]!;
      pilot.owned = true;
      if (pilot.p.isOnGround) pilot.p.takeoffMode = true;
      if (!ui.current.rate) ui.current.rate = 1;
      rate.value = String(ui.current.rate);
      flyButton.textContent = 'Release';
      panel.classList.add('flying');
      plane.disabled = true;
    }
    center();
  }
  function hide() {
    keys.clear();
    clearStick();
    ui.hidden = !ui.hidden;
    panel.hidden = ui.hidden;
    document.body.classList.toggle('lab-clean', ui.hidden);
  }
  area.onchange = () => ui.select(world[area.selectedIndex]!);
  view.onchange = center;
  button('focus').onclick = () => {
    release();
    center();
  };
  flyButton.onclick = fly;
  button('retry').onclick = () => retryAssets?.();
  button('reset').onclick = () => {
    retryAssets?.();
    release();
    ui.current.reset();
    if (!depot.hidden) depot.selectedIndex = 0;
    const restore: Record<string, string> = {
      'East hit': 'East hidden', 'East firing': 'East hidden', 'Engine hit': 'Train pass',
      'Wagon spark': 'Cargo', 'Engine disabled': 'Engine steam',
      'Wagon disabled': 'Wagon firing', 'Crossing disabled': 'Crossing fire',
      'Gun wreck': 'Gun pit', 'Depot blast': 'Depot yard', Hit: 'Face', Passed: 'Gate', Impact: 'Disc',
    };
    if (restore[view.value]) view.value = restore[view.value]!;
    else if (view.value in losses) view.selectedIndex = 0;
    center();
  };
  button('suzzara').onclick = () => location.assign(LAB_URL + '&exercise=suzzara');
  button('suffolk').onclick = () => location.assign(LAB_URL + '&exercise=suffolk');
  button('piave').onclick = () => location.assign(LAB_URL + '&exercise=piave');
  button('admin').hidden = !ADMIN_ENABLED;
  button('admin').onclick = () => {
    if (history.length === 1) window.close();
    window.setTimeout(() => location.assign('/admin'), 150);
  };
  button('more').onclick = () => (tools.hidden = !tools.hidden);
  button('hide').onclick = hide;
  button('blast').onclick = () => ui.current.destroy();
  rate.onchange = () => (ui.current.rate = Number(rate.value));
  audio.onchange = () => sound(audio.checked);
  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === 'KeyH' && !e.repeat) hide();
    if (e.code === 'Escape') {
      if (ui.hidden) hide();
      else if (ui.pilot >= 0) fly();
      else tools.hidden = true;
    }
    if (e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement) return;
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    keys.add(e.code);
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  panel.addEventListener('change', () => {
    if (document.activeElement instanceof HTMLSelectElement) document.activeElement.blur();
  });
  let stickX = 0,
    stickY = 0;
  function moveStick(e: PointerEvent) {
    const rect = stick.getBoundingClientRect();
    stickX = Math.max(-1, Math.min(1, (e.clientX - rect.left - rect.width / 2) / 32));
    stickY = Math.max(-1, Math.min(1, (e.clientY - rect.top - rect.height / 2) / 32));
    stick.firstElementChild!.setAttribute('style', `transform:translate(${stickX * 25}px,${stickY * 25}px)`);
  }
  stick.onpointerdown = (e) => {
    stick.setPointerCapture(e.pointerId);
    moveStick(e);
  };
  stick.onpointermove = (e) => {
    if (stick.hasPointerCapture(e.pointerId)) moveStick(e);
  };
  const clearStick = () => {
    stickX = stickY = 0;
    stick.firstElementChild!.removeAttribute('style');
  };
  stick.onlostpointercapture = clearStick;
  window.addEventListener('blur', () => {
    keys.clear();
    clearStick();
  });
  for (const b of panel.querySelectorAll<HTMLButtonElement>('[data-key]')) {
    b.onpointerdown = (e) => {
      b.setPointerCapture(e.pointerId);
      keys.add(b.dataset.key!);
    };
    b.onlostpointercapture = () => keys.delete(b.dataset.key!);
  }
  let x = 0,
    y = 0;
  canvas.onpointerdown = (e) => {
    if (ui.hidden) {
      hide();
      return;
    }
    canvas.setPointerCapture(e.pointerId);
    x = e.clientX;
    y = e.clientY;
  };
  canvas.onpointermove = (e) => {
    if (!canvas.hasPointerCapture(e.pointerId)) return;
    ui.dx += e.clientX - x;
    ui.dy += e.clientY - y;
    x = e.clientX;
    y = e.clientY;
  };
  canvas.onwheel = (e) => (ui.zoom += e.deltaY * 0.04);
  return ui;
}
