import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  MODELS,
  DEFAULT_MODEL_ID,
  USE_FALLBACK_CUBE,
  TARGET_MODEL_SIZE,
  SCALE_MIN,
  SCALE_MAX,
  COLOR_PRESETS,
  FINISH_PRESETS,
  FALLBACK_CUBE_COLOR
} from './config.js';

// Иерархия:
//   root   — позиция в мировых координатах (точка размещения), скрыт до размещения
//    └ pivot — вращение вокруг центра, масштаб и высота над поверхностью
//       └ holder — нормализованная модель с центром в начале координат
export class ModelManager {
  constructor(scene, { onNotice } = {}) {
    this.scene = scene;
    this.onNotice = onNotice || (() => {});
    this.loader = new GLTFLoader();

    this.root = new THREE.Group();
    this.root.visible = false;
    this.pivot = new THREE.Group();
    this.pivot.rotation.order = 'YXZ';
    this.root.add(this.pivot);
    scene.add(this.root);

    this.holder = null;
    this.exterior = null;
    this.section = null;
    this.view = 'exterior';
    this.records = [];       // материалы текущей модели с исходными значениями
    this.currentId = null;
    this.placed = false;
    this.loadToken = 0;

    this.rotationY = 0;
    this.tiltX = 0;
    this.userScale = 1;
    this.colorId = 'original';
    this.finishId = 'original';
  }

  get isPlaced() {
    return this.placed;
  }

  // Загрузка и замена модели с сохранением выбранного вида.
  async setModel(id) {
    const entry = MODELS.find((m) => m.id === id) || MODELS.find((m) => m.id === DEFAULT_MODEL_ID) || MODELS[0];
    const token = ++this.loadToken;

    let object = null;
    let section = null;
    let note = '';

    if (entry.url) {
      try {
        const gltf = await this.loader.loadAsync(entry.url);
        object = gltf.scene;
      } catch (error) {
        console.warn(`Не удалось загрузить модель ${entry.url}:`, error);
        note = `Модель «${entry.name}» (${entry.url}) не найдена или не загрузилась.`;
      }
    }

    if (object && token === this.loadToken && this.view === 'section') {
      ({ section, note } = await this.loadSection(entry));
    }

    // Пока грузилась эта модель, пользователь мог выбрать другую
    if (token !== this.loadToken) {
      if (object) this.disposeObject(object);
      if (section) this.disposeObject(section);
      return { stale: true };
    }

    if (!object) {
      if (entry.url && !USE_FALLBACK_CUBE && this.holder) {
        return { activeId: this.currentId, view: this.view, note: note + ' Остаётся предыдущий объект.' };
      }
      object = this.createFallbackCube();
      if (entry.url) note += ' Показан запасной куб.';
    }

    // Ориентация исходной анатомической модели сохраняется при сбросе управления.
    // Запасной куб не переворачиваем.
    if (!object.userData.isFallback) object.rotation.x += entry.rotationX || 0;
    this.swapObject(object, section);
    this.currentId = object.userData.isFallback && entry.url ? 'cube' : entry.id;
    this.showView(section ? 'section' : 'exterior');

    if (note) this.onNotice(note);
    return { activeId: this.currentId, view: this.view, note };
  }

  async loadSection(entry) {
    try {
      const { scene: section } = await this.loader.loadAsync(entry.sectionUrl);
      section.rotation.x += entry.rotationX;
      return { section, note: '' };
    } catch (error) {
      console.warn(`Не удалось загрузить разрез ${entry.sectionUrl}:`, error);
      return { section: null, note: `Разрез зуба «${entry.name}» не загрузился. Показан внешний вид.` };
    }
  }

  async setView(view) {
    const entry = MODELS.find((model) => model.id === this.currentId);
    if (!entry || view === this.view) return { view: this.view, note: '' };

    if (view === 'section' && !this.section) {
      const token = this.loadToken;
      const { section, note } = await this.loadSection(entry);
      if (token !== this.loadToken) {
        if (section) this.disposeObject(section);
        return { stale: true };
      }
      if (!section) return { view: this.view, note };
      this.section = section;
      this.holder.add(section);
      this.registerMaterials(section);
    }

    this.showView(view);
    return { view: this.view, note: '' };
  }

  showView(view) {
    this.view = view;
    this.exterior.visible = view === 'exterior';
    if (this.section) this.section.visible = view === 'section';
    this.applyColor(this.colorId);
    this.applyFinish(this.finishId);
    this.applyTransform();
  }

  createFallbackCube() {
    const geometry = new THREE.BoxGeometry(TARGET_MODEL_SIZE, TARGET_MODEL_SIZE, TARGET_MODEL_SIZE);
    const material = new THREE.MeshStandardMaterial({
      color: FALLBACK_CUBE_COLOR,
      roughness: 0.5,
      metalness: 0.1
    });
    const cube = new THREE.Mesh(geometry, material);
    cube.userData.isFallback = true;
    return cube;
  }

  swapObject(object, section) {
    if (this.holder) {
      this.pivot.remove(this.holder);
      this.disposeObject(this.holder);
    }

    this.records = [];
    this.registerMaterials(object);

    const holder = new THREE.Group();
    holder.add(object);
    this.normalize(holder, object);
    if (section) {
      holder.add(section);
      this.registerMaterials(section);
    }

    this.exterior = object;
    this.section = section;
    this.holder = holder;
    this.pivot.add(holder);
  }

  registerMaterials(object) {
    const isFallback = !!object.userData.isFallback;

    // Клонируем материалы, чтобы смена цвета не влияла на общие материалы
    object.traverse((child) => {
      if (!child.isMesh) return;
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      const cloned = mats.map((m) => (isFallback || m.name === 'Section tissues' ? m : m.clone()));
      child.material = Array.isArray(child.material) ? cloned : cloned[0];

      cloned.forEach((mat) => {
        // Цвета тканей соответствуют легенде и не зависят от отделки зуба.
        if (mat.name === 'Section tissues') return;
        this.records.push({
          mat,
          color: mat.color ? mat.color.clone() : null,
          roughness: mat.isMeshStandardMaterial ? mat.roughness : null,
          metalness: mat.isMeshStandardMaterial ? mat.metalness : null
        });
      });
    });
  }

  // Масштаб и центр геометрии определяем в локальной системе нового holder,
  // до подключения к уже размещённому или повёрнутому pivot.
  normalize(holder, object) {
    object.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(object, true);
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);

    const scale = maxDim > 0 ? TARGET_MODEL_SIZE / maxDim : 1;
    holder.scale.setScalar(scale);
    holder.position.copy(box.getCenter(new THREE.Vector3())).multiplyScalar(-scale);
  }

  // --- Размещение ---------------------------------------------------------
  place(position) {
    this.root.position.copy(position);
    this.root.visible = true;
    this.placed = true;
  }

  hide() {
    this.root.visible = false;
    this.placed = false;
  }

  // --- Трансформации ------------------------------------------------------
  rotateBy(degrees) {
    this.rotationY += THREE.MathUtils.degToRad(degrees);
    this.applyTransform();
  }

  tiltBy(degrees) {
    this.tiltX += THREE.MathUtils.degToRad(degrees);
    this.applyTransform();
  }

  scaleBy(factor) {
    this.userScale = THREE.MathUtils.clamp(this.userScale * factor, SCALE_MIN, SCALE_MAX);
    this.applyTransform();
  }

  resetTransform() {
    this.rotationY = 0;
    this.tiltX = 0;
    this.userScale = 1;
    this.applyTransform();
  }

  applyTransform() {
    this.pivot.rotation.x = this.tiltX;
    this.pivot.rotation.y = this.rotationY;
    this.pivot.scale.setScalar(this.userScale);
    if (!this.holder) return;

    // После изменения наклона нижняя реальная вершина снова ставится на
    // плоскость размещения. Центр по X/Z остаётся на точке размещения.
    this.pivot.position.y = 0;
    this.root.updateWorldMatrix(true, true);
    const active = this.view === 'section' ? this.section : this.exterior;
    const box = new THREE.Box3().setFromObject(active, true);
    if (!box.isEmpty()) {
      const surfaceY = this.root.getWorldPosition(new THREE.Vector3()).y;
      this.pivot.position.y = surfaceY - box.min.y;
    }
  }

  getScalePercent() {
    return Math.round(this.userScale * 100);
  }

  // --- Цвет и отделка -----------------------------------------------------
  setColor(id) {
    this.colorId = id;
    this.applyColor(id);
  }

  applyColor(id) {
    const preset = COLOR_PRESETS.find((c) => c.id === id) || COLOR_PRESETS[0];
    this.records.forEach((r) => {
      if (!r.mat.color || !r.color) return;
      if (preset.hex) {
        // Цвет умножается на baseColorMap, текстуры остаются видимыми
        r.mat.color.set(preset.hex);
      } else {
        r.mat.color.copy(r.color);
      }
    });
  }

  setFinish(id) {
    this.finishId = id;
    this.applyFinish(id);
  }

  applyFinish(id) {
    const preset = FINISH_PRESETS.find((f) => f.id === id) || FINISH_PRESETS[0];
    this.records.forEach((r) => {
      if (r.roughness === null) return;
      r.mat.roughness = preset.roughness === null ? r.roughness : preset.roughness;
      r.mat.metalness = preset.metalness === null ? r.metalness : preset.metalness;
    });
  }

  // --- Освобождение ресурсов ---------------------------------------------
  disposeObject(object) {
    object.traverse((child) => {
      if (!child.isMesh) return;
      if (child.geometry) child.geometry.dispose();
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      mats.forEach((mat) => {
        if (!mat) return;
        Object.values(mat).forEach((value) => {
          if (value && value.isTexture) value.dispose();
        });
        mat.dispose();
      });
    });
  }

  dispose() {
    this.loadToken++;
    if (this.holder) {
      this.pivot.remove(this.holder);
      this.disposeObject(this.holder);
      this.holder = null;
      this.exterior = null;
      this.section = null;
    }
    this.scene.remove(this.root);
  }
}
