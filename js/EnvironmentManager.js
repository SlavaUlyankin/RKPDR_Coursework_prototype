import * as THREE from 'three';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { HDRI_URL } from './config.js';

// Environment-освещение (IBL). scene.background не трогаем: в AR он должен оставаться прозрачным.
export class EnvironmentManager {
  constructor(renderer, scene) {
    this.renderer = renderer;
    this.scene = scene;
    this.envTexture = null;
  }

  // Возвращает { source: 'hdri' | 'room', message }
  async init() {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();

    try {
      const hdr = await new RGBELoader().loadAsync(HDRI_URL);
      hdr.mapping = THREE.EquirectangularReflectionMapping;
      this.envTexture = pmrem.fromEquirectangular(hdr).texture;
      hdr.dispose();
      this.scene.environment = this.envTexture;
      pmrem.dispose();
      return { source: 'hdri', message: '' };
    } catch (error) {
      console.warn('HDRI не загружен, используется RoomEnvironment:', error);
    }

    try {
      const room = new RoomEnvironment();
      this.envTexture = pmrem.fromScene(room, 0.04).texture;
      room.traverse((child) => {
        if (child.isMesh) {
          child.geometry.dispose();
          child.material.dispose();
        }
      });
      this.scene.environment = this.envTexture;
      pmrem.dispose();
      return { source: 'room', message: 'HDRI не найден, используется запасное окружение.' };
    } catch (error) {
      console.error('Не удалось создать окружение:', error);
      pmrem.dispose();
      this.scene.environment = null;
      return { source: 'none', message: 'Окружение не создано, используется базовый свет.' };
    }
  }

  dispose() {
    if (this.envTexture) {
      this.envTexture.dispose();
      this.envTexture = null;
    }
    this.scene.environment = null;
  }
}