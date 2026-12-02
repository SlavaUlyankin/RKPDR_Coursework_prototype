// Все пути относительные: работают и локально, и на https://username.github.io/repository-name/

// В исходном наборе отсутствуют зубы мудрости. Номера указаны по системе FDI.
const TOOTH_TYPES = [
  ['central-incisor', 'Центральный резец'],
  ['lateral-incisor', 'Боковой резец'],
  ['canine', 'Клык'],
  ['first-premolar', 'Первый премоляр'],
  ['second-premolar', 'Второй премоляр'],
  ['first-molar', 'Первый моляр'],
  ['second-molar', 'Второй моляр']
];

const QUADRANTS = [
  { prefix: 'upper-right', group: 'Верхняя челюсть — справа', fdi: 1, rotationX: Math.PI },
  { prefix: 'upper-left', group: 'Верхняя челюсть — слева', fdi: 2, rotationX: Math.PI },
  { prefix: 'lower-left', group: 'Нижняя челюсть — слева', fdi: 3, rotationX: 0 },
  { prefix: 'lower-right', group: 'Нижняя челюсть — справа', fdi: 4, rotationX: 0 }
];

export const MODELS = QUADRANTS.flatMap((quadrant) => TOOTH_TYPES.map(([type, label], index) => {
  const name = `${quadrant.prefix}-${type}`;
  const isDefault = name === 'upper-right-first-molar';
  return {
    id: isDefault ? 'main' : name,
    name: `${quadrant.fdi}${index + 1} — ${label}`,
    group: quadrant.group,
    url: isDefault ? './models/upper-right-first-molar.glb' : `./models/teeth/${name}.glb`,
    rotationX: quadrant.rotationX
  };
}));

export const DEFAULT_MODEL_ID = 'main';

// Если false и модель не загрузилась, остаётся предыдущий объект (куб не подставляется)
export const USE_FALLBACK_CUBE = false;

// Необязательный HDRI. Если файла нет, используется RoomEnvironment
export const HDRI_URL = './hdri/environment.hdr';

// Размер самой большой стороны модели после нормализации, метры
export const TARGET_MODEL_SIZE = 0.3;

// Пользовательский масштаб (множитель к нормализованному размеру)
export const SCALE_MIN = 0.25;
export const SCALE_MAX = 4;
export const SCALE_STEP = 1.25; // множитель за одно нажатие

// Шаг поворота, градусы
export const ROTATION_STEP = 15;
export const TILT_STEP = 15;

// Цвета. hex: null означает «оригинальный цвет материала»
export const COLOR_PRESETS = [
  { id: 'original', name: 'Оригинал', hex: null },
  { id: 'red', name: 'Красный', hex: '#e53935' },
  { id: 'orange', name: 'Оранжевый', hex: '#fb8c00' },
  { id: 'green', name: 'Зелёный', hex: '#43a047' },
  { id: 'blue', name: 'Синий', hex: '#1e88e5' },
  { id: 'white', name: 'Белый', hex: '#f5f5f5' }
];

// Отделка (PBR). null означает «оставить значение из модели»
export const FINISH_PRESETS = [
  { id: 'original', name: 'Оригинал', roughness: null, metalness: null },
  { id: 'matte', name: 'Матовый', roughness: 0.9, metalness: 0.0 },
  { id: 'glossy', name: 'Глянец', roughness: 0.15, metalness: 0.0 },
  { id: 'metal', name: 'Металл', roughness: 0.25, metalness: 1.0 }
];

// Цвет запасного куба по умолчанию
export const FALLBACK_CUBE_COLOR = 0xff6a00;
