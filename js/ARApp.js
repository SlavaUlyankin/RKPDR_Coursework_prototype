import * as THREE from 'three';

// Ядро AR: renderer, scene, camera, WebXR-сессия, hit-test, reticle, select, цикл рендера.
export class ARApp {
  // handlers: onStatus(text), onPlace(Vector3), onSessionStart({ domOverlay }), onSessionEnd()
  constructor({ container, overlayElement, handlers = {} }) {
    this.container = container;
    this.overlayElement = overlayElement;
    this.handlers = handlers;

    this.session = null;
    this.hitTestSource = null;
    this.reticleWasVisible = false;
    this.tmpPosition = new THREE.Vector3();

    this.initRenderer();
    this.initLights();
    this.initReticle();
    this.initController();

    window.addEventListener('resize', this.onResize);
    this.renderer.setAnimationLoop(this.render);
  }

  emitStatus(text) {
    if (this.handlers.onStatus) this.handlers.onStatus(text);
  }

  // --- Инициализация ------------------------------------------------------
  initRenderer() {
    this.scene = new THREE.Scene();
    this.scene.background = null; // прозрачный фон, чтобы была видна камера

    this.camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.01, 20);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.xr.enabled = true;
    // local is a core reference space; local-floor is not universally available.
    this.renderer.xr.setReferenceSpaceType('local');
    this.container.appendChild(this.renderer.domElement);
  }

  // Базовый свет слабый: основной вклад даёт environment (HDRI или RoomEnvironment)
  initLights() {
    const hemi = new THREE.HemisphereLight(0xffffff, 0xbbbbff, 0.4);
    hemi.position.set(0.5, 1, 0.25);
    this.scene.add(hemi);

    const dir = new THREE.DirectionalLight(0xffffff, 0.8);
    dir.position.set(1, 3, 2);
    this.scene.add(dir);
  }

  initReticle() {
    const geometry = new THREE.RingGeometry(0.12, 0.15, 32).rotateX(-Math.PI / 2);
    const material = new THREE.MeshBasicMaterial({ color: 0x00ff99 });
    this.reticle = new THREE.Mesh(geometry, material);
    this.reticle.matrixAutoUpdate = false; // матрица берётся из hit-test
    this.reticle.visible = false;
    this.scene.add(this.reticle);
  }

  initController() {
    this.controller = this.renderer.xr.getController(0);
    this.controller.addEventListener('select', this.onSelect);
    this.scene.add(this.controller);
  }

  // --- Поддержка WebXR ----------------------------------------------------
  async checkSupport() {
    if (!window.isSecureContext) {
      return { ok: false, message: 'Нужен HTTPS. Откройте страницу через GitHub Pages или localhost.' };
    }
    if (!('xr' in navigator)) {
      return { ok: false, message: 'WebXR не поддерживается в этом браузере. Используйте Chrome на Android.' };
    }
    try {
      const supported = await navigator.xr.isSessionSupported('immersive-ar');
      if (supported) {
        return { ok: true, message: 'Нажмите кнопку, чтобы начать AR' };
      }
      return { ok: false, message: 'Режим immersive-ar недоступен. Нужен Chrome на Android с ARCore.' };
    } catch (error) {
      console.error(error);
      return { ok: false, message: 'Не удалось проверить поддержку WebXR.' };
    }
  }

  // --- Сессия -------------------------------------------------------------
  async start() {
    if (this.session) return true;
    this.emitStatus('Разрешите доступ к камере');

    const sessionInit = {
      requiredFeatures: ['hit-test'],
      optionalFeatures: ['dom-overlay'],
      domOverlay: { root: this.overlayElement }
    };

    let session;
    try {
      session = await navigator.xr.requestSession('immersive-ar', sessionInit);
    } catch (error) {
      console.error(error);
      if (error && (error.name === 'NotAllowedError' || error.name === 'SecurityError')) {
        this.emitStatus(`Не выдано разрешение на AR (${error.name}). Проверьте разрешения браузера и повторите.`);
      } else {
        this.emitStatus(`Не удалось запустить AR (${error?.name || 'ошибка'}). Проверьте поддержку WebXR и hit-test на устройстве.`);
      }
      return false;
    }

    try {
      await this.onSessionStarted(session);
      return true;
    } catch (error) {
      console.error(error);
      this.emitStatus('Ошибка инициализации AR-сессии.');
      try { await session.end(); } catch (e) { /* уже завершена */ }
      return false;
    }
  }

  async onSessionStarted(session) {
    this.session = session;
    session.addEventListener('end', this.onSessionEnded);

    await this.renderer.xr.setSession(session);

    // Hit-test от viewer-пространства (направление взгляда камеры)
    const viewerSpace = await session.requestReferenceSpace('viewer');
    this.hitTestSource = await session.requestHitTestSource({ space: viewerSpace });

    this.reticleWasVisible = false;
    if (this.handlers.onSessionStart) {
      this.handlers.onSessionStart({ domOverlay: !!session.domOverlayState });
    }
    this.emitStatus('Наведите камеру на пол или другую плоскость');
  }

  end() {
    if (this.session) this.session.end();
  }

  onSessionEnded = () => {
    if (this.hitTestSource) {
      this.hitTestSource.cancel();
      this.hitTestSource = null;
    }
    if (this.session) {
      this.session.removeEventListener('end', this.onSessionEnded);
    }
    this.session = null;
    this.reticleWasVisible = false;
    this.reticle.visible = false;

    // В новой сессии система координат другая, объект нужно разместить заново
    if (this.handlers.onSessionEnd) this.handlers.onSessionEnd();
    this.emitStatus('Сессия завершена');
  };

  // --- Размещение ---------------------------------------------------------
  onSelect = () => {
    if (!this.session || !this.reticle.visible) return;
    // Берём позицию маркера. Объект лежит в сцене, а не в камере, поэтому остаётся на месте.
    this.tmpPosition.setFromMatrixPosition(this.reticle.matrix);
    if (this.handlers.onPlace) this.handlers.onPlace(this.tmpPosition);
  };

  // --- Цикл рендера -------------------------------------------------------
  render = (timestamp, frame) => {
    if (frame && this.hitTestSource) {
      const results = frame.getHitTestResults(this.hitTestSource);
      let visible = false;

      if (results.length > 0) {
        const pose = results[0].getPose(this.renderer.xr.getReferenceSpace());
        if (pose) {
          visible = true;
          this.reticle.matrix.fromArray(pose.transform.matrix);
        }
      }
      this.reticle.visible = visible;

      if (visible !== this.reticleWasVisible) {
        this.reticleWasVisible = visible;
        this.emitStatus(visible
          ? 'Нажмите на экран, чтобы разместить объект'
          : 'Наведите камеру на пол или другую плоскость');
      }
    }

    this.renderer.render(this.scene, this.camera);
  };

  onResize = () => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  };

  dispose() {
    this.renderer.setAnimationLoop(null);
    window.removeEventListener('resize', this.onResize);
    this.controller.removeEventListener('select', this.onSelect);
    if (this.session) this.session.end();
    this.reticle.geometry.dispose();
    this.reticle.material.dispose();
    this.renderer.dispose();
  }
}
