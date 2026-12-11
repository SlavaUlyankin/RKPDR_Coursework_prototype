import { ARApp } from './ARApp.js';
import { ModelManager } from './ModelManager.js';
import { UIManager } from './UIManager.js';
import { EnvironmentManager } from './EnvironmentManager.js';
import { DEFAULT_MODEL_ID, ROTATION_STEP, TILT_STEP, SCALE_STEP } from './config.js';

const overlay = document.getElementById('overlay');
const container = document.getElementById('canvas-container');

// Заметки (предупреждения о модели и окружении) выводятся одной строкой
const notes = { env: '', model: '', overlay: '' };
function refreshNotes() {
  ui.setNotes([notes.env, notes.model, notes.overlay].filter(Boolean).join(' '));
}

// --- Интерфейс --------------------------------------------------------------
const ui = new UIManager(overlay, {
  onStart: async () => {
    ui.setStartEnabled(false);
    const ok = await app.start();
    if (!ok) ui.setStartEnabled(true);
  },
  onExit: () => app.end(),
  onRotate: (dir) => models.rotateBy(dir * ROTATION_STEP),
  onTilt: (dir) => models.tiltBy(dir * TILT_STEP),
  onScale: (dir) => {
    models.scaleBy(dir > 0 ? SCALE_STEP : 1 / SCALE_STEP);
    ui.setScaleLabel(models.getScalePercent());
  },
  onReset: () => {
    models.resetTransform();
    ui.setScaleLabel(models.getScalePercent());
  },
  onColor: (id) => {
    models.setColor(id);
    ui.setActiveColor(id);
  },
  onFinish: (id) => {
    models.setFinish(id);
    ui.setActiveFinish(id);
  },
  onModel: (id) => selectModel(id),
  onView: (view) => selectView(view)
});

// --- AR-ядро ----------------------------------------------------------------
const app = new ARApp({
  container,
  overlayElement: overlay,
  handlers: {
    onStatus: (text) => ui.setStatus(text),
    onPlace: (position) => {
      models.place(position);
      ui.setPlaced(true);
      ui.setStatus('Объект размещён. Тап по плоскости перенесёт его.');
    },
    onSessionStart: ({ domOverlay }) => {
      ui.setARActive(true);
      notes.overlay = domOverlay
        ? ''
        : 'DOM Overlay не поддерживается: кнопки в AR недоступны.';
      refreshNotes();
    },
    onSessionEnd: () => {
      models.hide();
      ui.setPlaced(false);
      ui.setARActive(false);
      ui.setStartEnabled(true);
      notes.overlay = '';
      refreshNotes();
    }
  }
});

// --- Модель и окружение -----------------------------------------------------
const models = new ModelManager(app.scene);
const environment = new EnvironmentManager(app.renderer, app.scene);

async function selectModel(id) {
  // Во время AR главный статус сообщает о поверхности и размещении.
  // Состояние ресурса и ошибки отображаются отдельно в notes.model.
  if (!app.session) ui.setStatus('Загрузка модели...');
  ui.setViewBusy(true);
  const result = await models.setModel(id);
  if (result.stale) return;
  notes.model = result.note;
  refreshNotes();
  ui.setActiveModel(result.activeId);
  ui.setActiveView(result.view);
  ui.setViewsAvailable(result.activeId !== 'cube');
  ui.setViewBusy(false);
  if (!app.session) {
    ui.setStatus(result.note ? 'Не удалось загрузить модель. Проверьте сведения ниже.' : 'Модель загружена.');
  }
}

async function selectView(view) {
  ui.setViewBusy(true);
  const result = await models.setView(view);
  if (result.stale) return;
  notes.model = result.note;
  refreshNotes();
  ui.setActiveView(result.view);
  ui.setViewBusy(false);
}

async function init() {
  ui.setStatus('Загрузка ресурсов...');

  const [support] = await Promise.all([
    app.checkSupport(),
    (async () => {
      const env = await environment.init();
      notes.env = env.message;
      await selectModel(DEFAULT_MODEL_ID);
    })()
  ]);

  refreshNotes();
  ui.setStatus(support.message);
  ui.setStartEnabled(support.ok);
}

init();
