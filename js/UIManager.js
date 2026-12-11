import {
  MODELS,
  COLOR_PRESETS,
  FINISH_PRESETS,
  DEFAULT_MODEL_ID
} from './config.js';

// Весь интерфейс: привязка к HTML, генерация списков, статус, защита от select в AR.
export class UIManager {
  constructor(root, actions) {
    this.root = root;
    this.actions = actions;

    const $ = (id) => document.getElementById(id);
    this.statusEl = $('status');
    this.notesEl = $('notes');
    this.startBtn = $('start-button');
    this.exitBtn = $('exit-button');
    this.toggleBtn = $('toggle-controls');
    this.controlsEl = $('controls');
    this.viewsEl = $('model-views');
    this.viewButtonsEl = $('view-buttons');
    this.viewButtons = [...this.viewButtonsEl.querySelectorAll('button')];
    this.sectionLegendEl = $('section-legend');
    this.viewsAvailable = false;
    this.placed = false;
    this.scaleValueEl = $('scale-value');
    this.modelListEl = $('model-list');
    this.colorListEl = $('color-list');
    this.finishListEl = $('finish-list');

    this.buildLists();
    this.bindButtons();
    this.guardXrSelect();

    this.setActiveModel(DEFAULT_MODEL_ID);
    this.setActiveView('exterior');
    this.setActive(this.colorListEl, 'original');
    this.setActive(this.finishListEl, 'original');
    this.setScaleLabel(100);
  }

  buildLists() {
    let group;
    MODELS.forEach((model) => {
      if (!group || group.label !== model.group) {
        group = document.createElement('optgroup');
        group.label = model.group;
        this.modelListEl.appendChild(group);
      }
      const option = document.createElement('option');
      option.value = model.id;
      option.textContent = model.name;
      group.appendChild(option);
    });
    this.modelListEl.addEventListener('change', () => this.actions.onModel(this.modelListEl.value));

    COLOR_PRESETS.forEach((c) => {
      const btn = this.addItem(this.colorListEl, 'swatch', c.id, '', c.name, () => this.actions.onColor(c.id));
      if (c.hex) {
        btn.style.background = c.hex;
      } else {
        btn.classList.add('original');
      }
    });

    FINISH_PRESETS.forEach((f) => this.addItem(this.finishListEl, 'chip', f.id, f.name, null, () => this.actions.onFinish(f.id)));
  }

  addItem(container, className, id, text, title, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.dataset.id = id;
    btn.textContent = text;
    btn.setAttribute('aria-pressed', 'false');
    if (title) {
      btn.title = title;
      btn.setAttribute('aria-label', title);
    }
    btn.addEventListener('click', onClick);
    container.appendChild(btn);
    return btn;
  }

  bindButtons() {
    const $ = (id) => document.getElementById(id);
    $('btn-rotate-left').addEventListener('click', () => this.actions.onRotate(-1));
    $('btn-rotate-right').addEventListener('click', () => this.actions.onRotate(1));
    $('btn-tilt-forward').addEventListener('click', () => this.actions.onTilt(1));
    $('btn-tilt-back').addEventListener('click', () => this.actions.onTilt(-1));
    $('btn-scale-down').addEventListener('click', () => this.actions.onScale(-1));
    $('btn-scale-up').addEventListener('click', () => this.actions.onScale(1));
    $('btn-reset').addEventListener('click', () => this.actions.onReset());

    this.viewButtons.forEach((button) => {
      button.addEventListener('click', () => this.actions.onView(button.dataset.id));
    });

    this.startBtn.addEventListener('click', () => this.actions.onStart());
    this.exitBtn.addEventListener('click', () => this.actions.onExit());

    this.toggleBtn.addEventListener('click', () => {
      this.showControls(this.controlsEl.hidden);
    });

  }

  // Нажатия по интерфейсу не должны превращаться в select (размещение объекта).
  // beforexrselect всплывает, поэтому достаточно обработчика на контейнерах и кнопках.
  guardXrSelect() {
    const prevent = (event) => event.preventDefault();
    this.root.querySelectorAll('.ui-block').forEach((el) => {
      el.addEventListener('beforexrselect', prevent);
    });
  }

  setActive(container, id) {
    container.querySelectorAll('[data-id]').forEach((el) => {
      const on = el.dataset.id === id;
      el.classList.toggle('active', on);
      el.setAttribute('aria-pressed', String(on));
    });
  }

  setActiveModel(id) { this.modelListEl.value = id; }
  setActiveColor(id) { this.setActive(this.colorListEl, id); }
  setActiveFinish(id) { this.setActive(this.finishListEl, id); }

  setActiveView(view) {
    this.setActive(this.viewButtonsEl, view);
    this.sectionLegendEl.hidden = view !== 'section';
  }

  setViewsAvailable(available) {
    this.viewsAvailable = available;
    this.viewsEl.hidden = !this.placed || !available;
  }

  setViewBusy(busy) {
    this.viewButtons.forEach((button) => { button.disabled = busy; });
    this.viewButtonsEl.setAttribute('aria-busy', String(busy));
  }

  setScaleLabel(percent) {
    this.scaleValueEl.textContent = `${percent}%`;
  }

  setStatus(text) {
    this.statusEl.textContent = text;
  }

  setNotes(text) {
    this.notesEl.textContent = text;
    this.notesEl.hidden = !text;
  }

  setStartEnabled(enabled) {
    this.startBtn.disabled = !enabled;
  }

  showControls(show) {
    this.controlsEl.hidden = !show;
    this.toggleBtn.textContent = show ? 'Скрыть управление' : 'Показать управление';
    this.toggleBtn.setAttribute('aria-expanded', String(show));
  }

  setPlaced(placed) {
    if (placed && !this.placed) this.showControls(true);
    if (!placed) this.showControls(false);
    this.placed = placed;
    this.toggleBtn.hidden = !placed;
    this.viewsEl.hidden = !placed || !this.viewsAvailable;
  }

  setARActive(active) {
    document.documentElement.classList.toggle('ar-active', active);
    document.body.classList.toggle('ar-active', active);
    this.startBtn.hidden = active;
    this.exitBtn.hidden = !active;
  }
}
