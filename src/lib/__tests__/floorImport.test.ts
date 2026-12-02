import { describe, it, expect } from 'vitest';
import {
  ACCEPTED_FLOOR_FILE_TYPES,
  MAX_CANVAS_AREA,
  MAX_FLOOR_IMAGE_DIM,
  PDF_TARGET_LONG_SIDE,
  canKeepOriginalImage,
  defaultFloorName,
  fitWithin,
  floorImportConfirmLabel,
  importedFloorName,
  isPdfFile,
  isSupportedFloorFile,
  pdfOpenErrorMessage,
  pdfRenderScale,
  pluralFloors,
  rotatedSize,
} from '../floorImport';

const file = (name: string, type = '') => new File(['x'], name, { type });

describe('fitWithin', () => {
  it('menší obrázek nechá být a nezvětšuje ho', () => {
    expect(fitWithin(800, 600, 4096)).toEqual({ width: 800, height: 600, scale: 1 });
    expect(fitWithin(10, 10, 4096)).toEqual({ width: 10, height: 10, scale: 1 });
  });

  it('obrázek přesně na limitu se nemění', () => {
    expect(fitWithin(4096, 2000, 4096)).toEqual({ width: 4096, height: 2000, scale: 1 });
    expect(fitWithin(2000, 4096, 4096)).toEqual({ width: 2000, height: 4096, scale: 1 });
  });

  it('obrázek na šířku zmenší podle šířky', () => {
    expect(fitWithin(8192, 4096, 4096)).toEqual({ width: 4096, height: 2048, scale: 0.5 });
  });

  it('obrázek na výšku zmenší podle výšky', () => {
    expect(fitWithin(3000, 6000, 3000)).toEqual({ width: 1500, height: 3000, scale: 0.5 });
  });

  it('zaokrouhluje na celé pixely a zachová poměr stran', () => {
    const fit = fitWithin(5000, 3333, 4096);
    expect(fit.width).toBe(4096);
    expect(fit.height).toBe(Math.round(3333 * (4096 / 5000)));
    expect(fit.scale).toBeCloseTo(0.8192, 6);
  });

  it('z úzkého pruhu nikdy neudělá nulový rozměr', () => {
    const fit = fitWithin(100000, 3, 4096);
    expect(fit.width).toBe(4096);
    expect(fit.height).toBe(1);
  });

  it('nesmyslné vstupy vrací beze změny', () => {
    expect(fitWithin(0, 0, 4096)).toEqual({ width: 0, height: 0, scale: 1 });
    expect(fitWithin(500, 500, 0)).toEqual({ width: 500, height: 500, scale: 1 });
  });
});

describe('rotatedSize', () => {
  it('0° a 180° rozměry nechává', () => {
    expect(rotatedSize(300, 200, 0)).toEqual({ width: 300, height: 200 });
    expect(rotatedSize(300, 200, 180)).toEqual({ width: 300, height: 200 });
  });

  it('90° a 270° prohodí šířku s výškou', () => {
    expect(rotatedSize(300, 200, 90)).toEqual({ width: 200, height: 300 });
    expect(rotatedSize(300, 200, 270)).toEqual({ width: 200, height: 300 });
  });
});

describe('defaultFloorName', () => {
  it('čísluje nadzemní podlaží od jedné', () => {
    expect(defaultFloorName(0)).toBe('1. NP');
    expect(defaultFloorName(1)).toBe('2. NP');
    expect(defaultFloorName(11)).toBe('12. NP');
  });

  it('záporný nebo neplatný index bere jako první patro', () => {
    expect(defaultFloorName(-3)).toBe('1. NP');
    expect(defaultFloorName(Number.NaN)).toBe('1. NP');
  });
});

describe('importedFloorName', () => {
  it('bez názvu prvního patra čísluje za stávající patra', () => {
    expect(importedFloorName(0, 0)).toBe('1. NP');
    expect(importedFloorName(0, 2)).toBe('3. NP');
    expect(importedFloorName(1, 2)).toBe('4. NP');
    expect(importedFloorName(2, 2, undefined)).toBe('5. NP');
    expect(importedFloorName(0, 1, null)).toBe('2. NP');
  });

  it('první strana převezme název stávajícího patra bez podkladu', () => {
    expect(importedFloorName(0, 1, '1. NP')).toBe('1. NP');
    expect(importedFloorName(0, 3, 'Suterén')).toBe('Suterén');
    expect(importedFloorName(0, 1, '  Přízemí ')).toBe('Přízemí');
  });

  it('další strany se pak číslují o jedno níž', () => {
    // Jedno prázdné patro „1. NP": první strana ho doplní, druhá je 2. NP.
    expect(importedFloorName(1, 1, '1. NP')).toBe('2. NP');
    expect(importedFloorName(2, 1, '1. NP')).toBe('3. NP');
    // Tři patra, aktivní bez podkladu: nová patra pokračují čtvrtým.
    expect(importedFloorName(1, 3, 'Suterén')).toBe('4. NP');
    expect(importedFloorName(2, 3, 'Suterén')).toBe('5. NP');
  });

  it('prázdný název prvního patra nahradí číslo toho patra', () => {
    expect(importedFloorName(0, 1, '')).toBe('1. NP');
    expect(importedFloorName(0, 3, '   ')).toBe('3. NP');
    expect(importedFloorName(1, 3, '')).toBe('4. NP');
    expect(importedFloorName(0, 0, '')).toBe('1. NP');
  });
});

describe('skloňování pater', () => {
  it('1 patro, 2–4 patra, 5 a více pater', () => {
    expect(pluralFloors(1)).toBe('1 patro');
    expect(pluralFloors(2)).toBe('2 patra');
    expect(pluralFloors(4)).toBe('4 patra');
    expect(pluralFloors(5)).toBe('5 pater');
    expect(pluralFloors(12)).toBe('12 pater');
  });

  it('popisek tlačítka podle počtu vybraných stran', () => {
    expect(floorImportConfirmLabel(0)).toBe('Přidat patro');
    expect(floorImportConfirmLabel(1)).toBe('Přidat patro');
    expect(floorImportConfirmLabel(2)).toBe('Přidat 2 patra');
    expect(floorImportConfirmLabel(4)).toBe('Přidat 4 patra');
    expect(floorImportConfirmLabel(5)).toBe('Přidat 5 pater');
    expect(floorImportConfirmLabel(21)).toBe('Přidat 21 pater');
  });
});

describe('isPdfFile', () => {
  it('pozná PDF podle MIME typu', () => {
    expect(isPdfFile(file('vykres', 'application/pdf'))).toBe(true);
  });

  it('pozná PDF podle přípony, i velkými písmeny a bez typu', () => {
    expect(isPdfFile(file('vykres.pdf'))).toBe(true);
    expect(isPdfFile(file('VYKRES.PDF'))).toBe(true);
    expect(isPdfFile(file('vykres.Pdf', 'application/octet-stream'))).toBe(true);
  });

  it('obrázek ani soubor s „pdf" uprostřed názvu PDF není', () => {
    expect(isPdfFile(file('pudorys.png', 'image/png'))).toBe(false);
    expect(isPdfFile(file('moje.pdf.png', 'image/png'))).toBe(false);
    expect(isPdfFile(file('pdf'))).toBe(false);
  });
});

describe('isSupportedFloorFile', () => {
  it('přijme PNG, JPG, WebP a PDF podle MIME typu', () => {
    for (const type of ACCEPTED_FLOOR_FILE_TYPES.split(',')) {
      expect(isSupportedFloorFile(file('soubor', type))).toBe(true);
    }
  });

  it('bez MIME typu rozhoduje přípona, i velkými písmeny', () => {
    expect(isSupportedFloorFile(file('pudorys.PNG'))).toBe(true);
    expect(isSupportedFloorFile(file('pudorys.jpeg'))).toBe(true);
    expect(isSupportedFloorFile(file('pudorys.JPG', 'application/octet-stream'))).toBe(true);
    expect(isSupportedFloorFile(file('pudorys.webp'))).toBe(true);
    expect(isSupportedFloorFile(file('VYKRES.PDF'))).toBe(true);
  });

  it('odmítne jiné formáty', () => {
    expect(isSupportedFloorFile(file('foto.heic', 'image/heic'))).toBe(false);
    expect(isSupportedFloorFile(file('animace.gif', 'image/gif'))).toBe(false);
    expect(isSupportedFloorFile(file('vykres.dwg'))).toBe(false);
    expect(isSupportedFloorFile(file('poznamky.txt', 'text/plain'))).toBe(false);
    expect(isSupportedFloorFile(file('bez-pripony'))).toBe(false);
  });

  it('přípona nepřebije jiný známý MIME typ', () => {
    expect(isSupportedFloorFile(file('falesny.png', 'image/gif'))).toBe(false);
  });
});

describe('pdfRenderScale', () => {
  it('A4 na výšku dostane delší stranu na cílovou velikost', () => {
    const scale = pdfRenderScale(595, 842, PDF_TARGET_LONG_SIDE);
    expect(842 * scale).toBeCloseTo(PDF_TARGET_LONG_SIDE, 6);
  });

  it('velký výkres se pro cílovou velikost zmenšuje', () => {
    const scale = pdfRenderScale(3370, 2384, PDF_TARGET_LONG_SIDE);
    expect(scale).toBeLessThan(1);
    expect(3370 * scale).toBeCloseTo(PDF_TARGET_LONG_SIDE, 6);
  });

  it('plocha plátna nepřekročí limit Safari ani při velkém požadavku', () => {
    const scale = pdfRenderScale(1000, 1000, 8000);
    expect(1000 * scale * 1000 * scale).toBeLessThanOrEqual(MAX_CANVAS_AREA + 1);
    expect(1000 * scale).toBeCloseTo(4096, 6);
  });

  it('běžná cílová velikost se do limitu vejde bez omezení', () => {
    expect(PDF_TARGET_LONG_SIDE * PDF_TARGET_LONG_SIDE).toBeLessThanOrEqual(MAX_CANVAS_AREA);
    expect(pdfRenderScale(500, 500, PDF_TARGET_LONG_SIDE)).toBeCloseTo(PDF_TARGET_LONG_SIDE / 500, 9);
  });

  it('nulová strana nevede k dělení nulou', () => {
    expect(pdfRenderScale(0, 842, 3200)).toBe(1);
    expect(pdfRenderScale(595, 842, 0)).toBe(1);
  });
});

describe('canKeepOriginalImage', () => {
  it('PNG a WebP v limitu bez otočení zůstávají v původní podobě', () => {
    expect(canKeepOriginalImage('image/png', 2000, 1500, 0)).toBe(true);
    expect(canKeepOriginalImage('image/webp', MAX_FLOOR_IMAGE_DIM, 100, 0)).toBe(true);
  });

  it('otočený nebo příliš velký obrázek se překóduje', () => {
    expect(canKeepOriginalImage('image/png', 2000, 1500, 90)).toBe(false);
    expect(canKeepOriginalImage('image/png', MAX_FLOOR_IMAGE_DIM + 1, 100, 0)).toBe(false);
    expect(canKeepOriginalImage('image/webp', 100, MAX_FLOOR_IMAGE_DIM + 1, 0)).toBe(false);
  });

  it('JPEG se překóduje vždy, kvůli orientaci z EXIF', () => {
    expect(canKeepOriginalImage('image/jpeg', 800, 600, 0)).toBe(false);
    expect(canKeepOriginalImage('', 800, 600, 0)).toBe(false);
  });
});

describe('pdfOpenErrorMessage', () => {
  it('zaheslované PDF', () => {
    const message = pdfOpenErrorMessage({ name: 'PasswordException', message: 'No password given' }, 'dum.pdf');
    expect(message).toContain('dum.pdf');
    expect(message).toContain('chráněný heslem');
  });

  it('poškozené PDF', () => {
    const err = Object.assign(new Error('Invalid PDF structure.'), { name: 'InvalidPDFException' });
    expect(pdfOpenErrorMessage(err, 'dum.pdf')).toContain('poškozený');
  });

  it('jiná chyba dostane obecnou hlášku se jménem souboru', () => {
    expect(pdfOpenErrorMessage(new Error('boom'), 'dum.pdf')).toBe('Soubor „dum.pdf“ se nepodařilo otevřít.');
    expect(pdfOpenErrorMessage(null, 'dum.pdf')).toBe('Soubor „dum.pdf“ se nepodařilo otevřít.');
  });
});
