// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { FlightArrival } from '../src/ui/flightArrival.ts';

it.each([
  ['prologue', 'Suzzara · Itália'],
  ['suffolk', 'Suffolk · Estados Unidos'],
  ['piave', 'Ponte do Piave · Itália'],
  ['segunda', 'Pisa · Itália'],
  ['rail', 'Itália · 10 de dezembro de 1944'],
] as const)('shows %s once for three unpaused seconds clear of speech', (place, text) => {
  const hud = document.createElement('div');
  const canvas = document.createElement('canvas');
  const radio = document.createElement('div');
  radio.className = 'hud-radio is-visible';
  hud.append(radio);
  const arrival = new FlightArrival(hud, canvas);
  const title = hud.querySelector<HTMLElement>('.flight-place')!;
  vi.spyOn(title, 'offsetTop', 'get').mockReturnValue(8);
  vi.spyOn(title, 'getBoundingClientRect').mockReturnValue(new DOMRect(200, 8, 240, 26));
  vi.spyOn(radio, 'getBoundingClientRect').mockReturnValue(new DOMRect(240, 10, 160, 40));
  arrival.start(place);
  arrival.update(0.06, false);
  expect(title.textContent).toBe(text);
  expect(title.style.transform).toBe('translateY(46px)');
  expect(Number(canvas.style.opacity)).toBeGreaterThan(0);
  arrival.update(10, true);
  expect(title.hidden).toBe(true);
  radio.remove();
  arrival.update(2.93, false);
  expect(title.hidden).toBe(false);
  expect(title.style.transform).toBe('');
  arrival.update(0.02, false);
  expect(title.hidden).toBe(true);
  expect(canvas.style.opacity).toBe('');
  arrival.start(place);
  arrival.clear();
  arrival.update(1, false);
  expect(title.hidden).toBe(true);
});

it('reveals only the runway canvas while the tower caption stays visible', () => {
  const hud = document.createElement('div');
  const canvas = document.createElement('canvas');
  const radio = document.createElement('div');
  radio.className = 'hud-radio is-visible';
  hud.append(radio);
  const arrival = new FlightArrival(hud, canvas);
  arrival.start(null);
  expect(canvas.style.opacity).toBe('0');
  arrival.update(1, true);
  expect(canvas.style.opacity).toBe('0');
  arrival.update(0.06, false);
  expect(Number(canvas.style.opacity)).toBeGreaterThan(0);
  expect(hud.querySelector<HTMLElement>('.flight-place')!.hidden).toBe(true);
  expect(radio.hidden).toBe(false);
  arrival.update(0.5, false);
  expect(canvas.style.opacity).toBe('');
});
