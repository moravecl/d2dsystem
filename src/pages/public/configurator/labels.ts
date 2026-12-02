export const HEATING_LABELS: Record<string, string> = {
  heat_pump: 'Tepelné čerpadlo',
  electroboiler: 'Elektrokotel',
  gas_boiler: 'Plynový kotel',
  solid_fuel: 'Tuhá paliva (krb/kotel)',
  electric_mats: 'Elektrické rohože',
  hp_floor: 'TČ + podlahové topení',
  hp_radiator: 'TČ + radiátory',
  electro: 'Elektrokotel',
};

export const DISTRIBUTION_LABELS: Record<string, string> = {
  floor_wet: 'Podlahové (mokrá)',
  floor_dry: 'Podlahové (suchá)',
  radiators: 'Radiátory',
};

export const RECUP_LABELS: Record<string, string> = {
  premium: 'Prémiová rekuperace',
  yes: 'Standardní rekuperace',
  no: 'Bez rekuperace',
};

export const FVE_LABELS: Record<string, string> = {
  none: 'Bez FVE',
  basic: 'Základní (3-4 kWp)',
  optimum: 'Optimum (6-8 kWp + baterie)',
  max: 'Maximum (10+ kWp + baterie + wallbox)',
};

export const SMART_LABELS: Record<string, string> = {
  none: 'Bez smart home',
  basic: 'Základní smart home',
  loxone: 'Loxone',
};

export const ALARM_LABELS: Record<string, string> = {
  none: 'Bez alarmu',
  prep: 'Příprava kabeláže',
  full: 'Kompletní alarm Jablotron',
};

export const CAMERA_LABELS: Record<string, string> = {
  none: 'Bez kamer',
  prep: 'Příprava rozvodů',
  full: 'Kompletní kamerový systém',
};

export const SECTOR_LABELS: Record<string, string> = {
  heating: 'Vytápění',
  air: 'Vzduchotechnika',
  energy_basic: 'Fotovoltaika - základní',
  energy_optimum: 'Fotovoltaika - optimum',
  energy_max: 'Fotovoltaika - maximum',
};

export function labelFor(map: Record<string, string>, key: string): string {
  return map[key] || key;
}
