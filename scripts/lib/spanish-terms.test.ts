import { describe, expect, it } from 'vitest';
import { rejectReason } from '../translate/string-table';
import { misleadingTerm } from './spanish-terms';

describe('words that say another thing', () => {
  const rally = "South Korean students plan Seoul rally against chief justice's impeachment";
  it('an impeachment is not a removal', () => {
    expect(misleadingTerm(rally, 'Estudiantes preparan una marcha contra la destitución del presidente de la Corte')).toContain('juicio político');
    expect(misleadingTerm(rally, 'Estudiantes preparan una marcha contra el juicio político al presidente de la Corte')).toBeNull();
    expect(misleadingTerm('Congress removes President Peña in impeachment', 'El Congreso destituye al presidente Peña')).toBeNull();
    expect(rejectReason(rally, 'Estudiantes surcoreanos marchan en Seúl contra la destitución del presidente de la Corte', 'es')).toContain('juicio político');
  });
  it('a year-end chart is no tour', () => {
    expect(misleadingTerm('Record $586.3M Year-End Tour Gross', 'Récord de 586.3 millones en la gira de fin de año')).toContain('lista anual');
  });
});
