import { LAB_URL } from '../debug/gate.ts';
import {
  TUNING_SPEC,
  mergeLiveTuning,
  sanitizeLiveTuning,
  type LiveTuning,
  type TuningFieldSpec,
  type TuningGroup,
  type TuningKey,
} from '../tuning/tuningSchema.ts';
import { getLiveTuningController, type TuningController } from '../tuning/liveTuningController.ts';
import './adminTuning.css';

const GROUP_LABELS: Readonly<Record<TuningGroup, string>> = {
  fog: 'Neblina & Vale',
  lighting: 'Sol & Iluminação',
  flight: 'Voo & Câmera',
};
const GROUP_ORDER: readonly TuningGroup[] = ['fog', 'lighting', 'flight'];
const DIFF_EPSILON = 1e-9;

interface SliderRow {
  field: TuningFieldSpec;
  input: HTMLInputElement;
  readout: HTMLSpanElement;
  row: HTMLElement;
}

interface TuningPayload {
  tuning?: unknown;
  updatedAt?: unknown;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function appendGymLink(parent: HTMLElement): void {
  if (!LAB_URL) return;
  const link = el('a', 'sap-admin-btn', 'Gameplay Gym ↗');
  link.href = LAB_URL;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.title = 'Abrir em nova aba';
  parent.append(link);
}

function decimalsForStep(step: number): number {
  if (!Number.isFinite(step) || step <= 0) return 2;
  if (step >= 1) return 0;
  const text = String(step);
  const dot = text.indexOf('.');
  return dot < 0 ? 0 : Math.min(4, text.length - dot - 1);
}

function formatValue(field: TuningFieldSpec, value: number): string {
  const fixed = value.toFixed(decimalsForStep(field.step));
  if (!field.unit) return fixed;
  return field.unit === '°' ? `${fixed}°` : `${fixed} ${field.unit}`;
}

function isolateKeyboard(root: HTMLElement): void {
  for (const type of ['keydown', 'keyup', 'keypress', 'selectstart'] as const) {
    root.addEventListener(type, (event) => {
      event.stopPropagation();
    });
  }
}

class AdminTuningPanel {
  private readonly root: HTMLElement;
  private readonly controller: TuningController;
  private saved: LiveTuning;
  private updatedAt: string | null = null;
  private view: 'loading' | 'login' | 'drawer' | 'hidden' = 'loading';
  private collapsed = false;
  private busy = false;
  private bannerTimer: ReturnType<typeof setTimeout> | null = null;
  private sliders = new Map<TuningKey, SliderRow>();
  private drawerEl: HTMLElement | null = null;
  private pillEl: HTMLButtonElement | null = null;
  private dirtyBadge: HTMLElement | null = null;
  private bannerEl: HTMLElement | null = null;
  private metaEl: HTMLElement | null = null;
  private actionButtons: HTMLButtonElement[] = [];

  constructor(root: HTMLElement, controller: TuningController) {
    this.root = root;
    this.controller = controller;
    this.saved = controller.getDefaults();
    isolateKeyboard(root);
  }

  async start(): Promise<void> {
    this.controller.subscribe(() => this.refreshRows());
    this.view = 'loading';
    const auth = await this.fetchAuth();
    if (this.view !== 'loading') return;
    if (auth.authenticated) await this.enterDrawer();
    else this.renderLogin(auth.configured);
  }

  private async fetchAuth(): Promise<{ authenticated: boolean; configured: boolean }> {
    try {
      const res = await fetch('/api/tuning-auth', { cache: 'no-store', credentials: 'same-origin' });
      if (!res.ok) return { authenticated: false, configured: res.status !== 503 };
      const data = (await res.json()) as { authenticated?: unknown; configured?: unknown };
      return { authenticated: data.authenticated === true, configured: data.configured !== false };
    } catch {
      return { authenticated: false, configured: true };
    }
  }

  private async fetchRemoteTuning(): Promise<{ tuning: Partial<LiveTuning>; updatedAt: string | null }> {
    try {
      const res = await fetch('/api/tuning?fresh=1', {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      if (!res.ok) return { tuning: {}, updatedAt: null };
      const data = (await res.json()) as TuningPayload;
      return {
        tuning: sanitizeLiveTuning(data.tuning),
        updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : null,
      };
    } catch {
      return { tuning: {}, updatedAt: null };
    }
  }

  private async enterDrawer(): Promise<void> {
    this.view = 'drawer';
    this.collapsed = false;
    const remote = await this.fetchRemoteTuning();
    if (this.view !== 'drawer') return;
    this.saved = mergeLiveTuning(remote.tuning);
    this.updatedAt = remote.updatedAt;
    this.controller.apply(this.saved);
    this.renderDrawer();
  }

  private renderLogin(configured: boolean, initialError = ''): void {
    this.view = 'login';
    this.drawerEl = null;
    this.pillEl = null;
    this.dirtyBadge = null;
    this.bannerEl = null;
    this.metaEl = null;
    this.sliders.clear();
    this.actionButtons = [];
    this.root.classList.remove('is-collapsed');
    this.root.innerHTML = '';

    const backdrop = el('div', 'sap-admin-backdrop');
    const card = el('div', 'sap-admin-card');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-label', 'Acesso administrativo');

    const close = el('button', 'sap-admin-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'Fechar');
    close.addEventListener('click', () => this.hide());

    const eyebrow = el('div', 'sap-admin-eyebrow', 'Senta a Pua! · Controle ao Vivo');
    const title = el('h2', 'sap-admin-title', 'Ajustes ao Vivo');

    const form = el('form', 'sap-admin-form');
    const label = el('label', 'sap-admin-field-label', 'Senha de Administrador');
    label.htmlFor = 'sap-admin-password';
    const input = el('input', 'sap-admin-input');
    input.id = 'sap-admin-password';
    input.type = 'password';
    input.autocomplete = 'current-password';
    input.placeholder = '••••••••';
    input.setAttribute('autocapitalize', 'off');
    input.spellcheck = false;
    const error = el('div', 'sap-admin-error', initialError);
    error.setAttribute('role', 'alert');
    if (initialError) error.classList.add('is-visible');
    const submit = el('button', 'sap-admin-btn sap-admin-btn-primary', 'Entrar');
    submit.type = 'submit';

    input.addEventListener('input', () => {
      if (error.textContent) {
        error.textContent = '';
        error.classList.remove('is-visible');
      }
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const password = input.value;
      if (!password) {
        error.textContent = 'Digite a senha de administrador.';
        error.classList.add('is-visible');
        input.focus();
        return;
      }
      void this.submitLogin(password, error, submit, input);
    });

    form.append(label, input, error, submit);
    card.append(close, eyebrow);
    appendGymLink(card);
    card.append(title);
    if (!configured) {
      card.append(el('div', 'sap-admin-notice', 'Admin não configurado neste ambiente.'));
    }
    card.append(form);
    backdrop.append(card);
    this.root.append(backdrop);
    if (!LAB_URL) requestAnimationFrame(() => input.focus());
  }

  private async submitLogin(
    password: string,
    error: HTMLElement,
    submit: HTMLButtonElement,
    input: HTMLInputElement,
  ): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    submit.disabled = true;
    try {
      const res = await fetch('/api/tuning-auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ password }),
      });
      if (res.ok) {
        const data = (await res.json()) as { authenticated?: unknown };
        if (data.authenticated === true) {
          this.busy = false;
          await this.enterDrawer();
          return;
        }
      }
      if (res.status === 503) {
        error.textContent = 'Admin não configurado no servidor (ADMIN_PASSWORD / SESSION_SECRET).';
      } else if (res.status === 401) {
        error.textContent = 'Senha incorreta.';
      } else {
        error.textContent = 'Não foi possível entrar. Tente novamente.';
      }
      error.classList.add('is-visible');
      input.select();
    } catch {
      error.textContent = 'Não foi possível conectar ao servidor.';
      error.classList.add('is-visible');
    } finally {
      this.busy = false;
      if (this.view === 'login') submit.disabled = false;
      else if (this.view === 'drawer') this.setBusy(false);
    }
  }

  private renderDrawer(): void {
    this.root.innerHTML = '';
    this.root.classList.remove('is-collapsed');
    this.sliders.clear();
    this.actionButtons = [];

    const pill = el('button', 'sap-admin-pill', '⚙ Ajustes');
    pill.type = 'button';
    pill.setAttribute('aria-label', 'Abrir ajustes ao vivo');
    pill.addEventListener('click', () => this.setCollapsed(false));
    this.pillEl = pill;

    const drawer = el('aside', 'sap-admin-drawer');
    drawer.setAttribute('aria-label', 'Ajustes ao vivo');

    const header = el('div', 'sap-admin-header');
    const headings = el('div', 'sap-admin-headings');
    const title = el('div', 'sap-admin-drawer-title', 'Live Tuning');
    this.dirtyBadge = el('div', 'sap-admin-dirty', 'Alterações não salvas');
    headings.append(title, this.dirtyBadge);
    const collapse = el('button', 'sap-admin-collapse', 'Recolher');
    collapse.type = 'button';
    collapse.addEventListener('click', () => this.setCollapsed(true));
    header.append(headings, collapse);

    const body = el('div', 'sap-admin-body');
    appendGymLink(body);
    for (const group of GROUP_ORDER) {
      const fields = TUNING_SPEC.filter((field) => field.group === group);
      if (fields.length === 0) continue;
      const section = el('section', 'sap-admin-group');
      section.append(el('h3', 'sap-admin-group-title', GROUP_LABELS[group]));
      for (const field of fields) section.append(this.buildSliderRow(field));
      body.append(section);
    }

    const footer = el('div', 'sap-admin-footer');
    this.bannerEl = el('div', 'sap-admin-banner');
    this.bannerEl.setAttribute('role', 'status');
    this.metaEl = el('div', 'sap-admin-meta');

    const saveBtn = el('button', 'sap-admin-btn sap-admin-btn-primary', 'Salvar ao Vivo');
    saveBtn.type = 'button';
    saveBtn.addEventListener('click', () => {
      void this.saveLive();
    });
    const resetBtn = el('button', 'sap-admin-btn', 'Restaurar Padrão');
    resetBtn.type = 'button';
    resetBtn.addEventListener('click', () => {
      void this.restoreDefaults();
    });
    const logoutBtn = el('button', 'sap-admin-btn sap-admin-btn-ghost', 'Sair');
    logoutBtn.type = 'button';
    logoutBtn.addEventListener('click', () => {
      void this.logout();
    });
    this.actionButtons = [saveBtn, resetBtn, logoutBtn];
    footer.append(this.bannerEl, this.metaEl, saveBtn, resetBtn, logoutBtn);

    drawer.append(header, body, footer);
    this.drawerEl = drawer;
    this.root.append(pill, drawer);
    this.applyCollapsed();
    this.refreshRows();
    this.updateMeta();
    this.setBusy(this.busy);
  }

  private buildSliderRow(field: TuningFieldSpec): HTMLElement {
    const row = el('div', 'sap-admin-row');
    row.dataset.key = field.key;
    const top = el('div', 'sap-admin-row-top');
    const label = el('label', 'sap-admin-row-label', field.label);
    const inputId = `sap-admin-${field.key}`;
    label.htmlFor = inputId;
    const readout = el('span', 'sap-admin-readout');
    top.append(label, readout);

    const input = el('input', 'sap-admin-slider');
    input.id = inputId;
    input.type = 'range';
    input.min = String(field.min);
    input.max = String(field.max);
    input.step = String(field.step);
    input.value = String(this.controller.getCurrent()[field.key]);
    input.setAttribute('aria-label', field.label);
    input.addEventListener('input', () => {
      const value = Number(input.value);
      if (!Number.isFinite(value)) return;
      const partial: Partial<LiveTuning> = {};
      partial[field.key] = value;
      this.controller.apply(partial);
    });

    row.append(top, input);
    this.sliders.set(field.key, { field, input, readout, row });
    return row;
  }

  private refreshRows(): void {
    if (this.sliders.size === 0) return;
    const current = this.controller.getCurrent();
    let anyDirty = false;
    for (const [key, row] of this.sliders) {
      const value = current[key];
      if (Number(row.input.value) !== value) row.input.value = String(value);
      row.readout.textContent = formatValue(row.field, value);
      const dirty = Math.abs(value - this.saved[key]) > DIFF_EPSILON;
      row.row.classList.toggle('is-dirty', dirty);
      if (dirty) anyDirty = true;
    }
    if (this.dirtyBadge) this.dirtyBadge.classList.toggle('is-visible', anyDirty);
  }

  private setCollapsed(collapsed: boolean): void {
    this.collapsed = collapsed;
    this.applyCollapsed();
  }

  private applyCollapsed(): void {
    this.root.classList.toggle('is-collapsed', this.collapsed);
    if (this.pillEl) this.pillEl.hidden = !this.collapsed;
    if (this.drawerEl) this.drawerEl.hidden = this.collapsed;
  }

  private updateMeta(): void {
    if (!this.metaEl) return;
    if (!this.updatedAt) {
      this.metaEl.textContent = 'Ajustes ao vivo: padrão do jogo';
      return;
    }
    const date = new Date(this.updatedAt);
    this.metaEl.textContent = Number.isNaN(date.getTime())
      ? 'Ajustes ao vivo salvos'
      : `Último salvamento: ${date.toLocaleString('pt-BR')}`;
  }

  private showBanner(message: string, tone: 'success' | 'error'): void {
    const banner = this.bannerEl;
    if (!banner) return;
    if (this.bannerTimer !== null) {
      clearTimeout(this.bannerTimer);
      this.bannerTimer = null;
    }
    banner.textContent = message;
    banner.classList.remove('is-success', 'is-error');
    banner.classList.add('is-visible', tone === 'success' ? 'is-success' : 'is-error');
    if (tone === 'success') {
      this.bannerTimer = setTimeout(() => {
        banner.classList.remove('is-visible');
        this.bannerTimer = null;
      }, 3200);
    }
  }

  private setBusy(busy: boolean): void {
    this.busy = busy;
    for (const button of this.actionButtons) button.disabled = busy;
  }

  private async saveLive(): Promise<void> {
    if (this.busy) return;
    this.setBusy(true);
    try {
      const res = await fetch('/api/tuning', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ tuning: this.controller.getCurrent() }),
      });
      if (res.status === 401) {
        this.handleUnauthorized();
        return;
      }
      if (!res.ok) {
        this.showBanner('Falha ao salvar ao vivo. Tente novamente.', 'error');
        return;
      }
      const data = (await res.json()) as TuningPayload;
      const saved = mergeLiveTuning(sanitizeLiveTuning(data.tuning));
      this.saved = saved;
      this.controller.apply(saved);
      this.updatedAt = typeof data.updatedAt === 'string' ? data.updatedAt : null;
      this.updateMeta();
      this.refreshRows();
      this.showBanner('Salvo ao vivo para todos os jogadores!', 'success');
    } catch {
      this.showBanner('Falha ao salvar ao vivo. Tente novamente.', 'error');
    } finally {
      this.setBusy(false);
    }
  }

  private async restoreDefaults(): Promise<void> {
    if (this.busy) return;
    this.setBusy(true);
    try {
      const res = await fetch('/api/tuning', { method: 'DELETE', credentials: 'same-origin' });
      if (res.status === 401) {
        this.handleUnauthorized();
        return;
      }
      if (!res.ok) {
        this.showBanner('Falha ao restaurar o padrão.', 'error');
        return;
      }
      let updatedAt: string | null = null;
      try {
        const data = (await res.json()) as TuningPayload;
        if (typeof data.updatedAt === 'string') updatedAt = data.updatedAt;
      } catch {
        // response body is optional for reset confirmation
      }
      this.controller.reset();
      this.saved = this.controller.getDefaults();
      this.updatedAt = updatedAt;
      this.updateMeta();
      this.refreshRows();
      this.showBanner('Padrão restaurado para todos os jogadores.', 'success');
    } catch {
      this.showBanner('Falha ao restaurar o padrão.', 'error');
    } finally {
      this.setBusy(false);
    }
  }

  private async logout(): Promise<void> {
    if (this.busy) return;
    this.setBusy(true);
    try {
      await fetch('/api/tuning-auth', { method: 'DELETE', credentials: 'same-origin' });
    } catch {
      // return to login card even if server is unreachable
    }
    this.setBusy(false);
    if (this.bannerTimer !== null) {
      clearTimeout(this.bannerTimer);
      this.bannerTimer = null;
    }
    this.renderLogin(true);
  }

  private handleUnauthorized(): void {
    this.setBusy(false);
    if (this.bannerTimer !== null) {
      clearTimeout(this.bannerTimer);
      this.bannerTimer = null;
    }
    this.renderLogin(true, 'Sessão expirada. Faça login novamente.');
  }

  private hide(): void {
    this.view = 'hidden';
    this.drawerEl = null;
    this.pillEl = null;
    this.dirtyBadge = null;
    this.bannerEl = null;
    this.metaEl = null;
    this.sliders.clear();
    this.actionButtons = [];
    this.root.classList.remove('is-collapsed');
    this.root.innerHTML = '';
  }
}

let mounted = false;

export function mountAdminTuning(): void {
  if (mounted) return;
  const controller = getLiveTuningController();
  if (!controller) return;
  mounted = true;
  if (LAB_URL) void import('../debug/labAdmin.css');
  const root = el('div', 'sap-admin-root');
  document.body.appendChild(root);
  const panel = new AdminTuningPanel(root, controller);
  void panel.start();
}
