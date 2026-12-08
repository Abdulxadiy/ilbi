import { productHue, productInitials } from '../src/components/ui/ProductMark';

describe('product mark', () => {
  test('takes the first letters of the first two words', () => {
    expect(productInitials('Kungaboqar yog‘i 1 l')).toBe('KY');
    expect(productInitials('Non')).toBe('NO');
    expect(productInitials('«Shirin» pechene')).toBe('SP');
    expect(productInitials('   ')).toBe('?');
    expect(productInitials(undefined)).toBe('?');
  });

  test('the same name always gets the same colour', () => {
    expect(productHue('Sut 1 l')).toBe(productHue('Sut 1 l'));
    expect(productHue('Sut 1 l')).not.toBe(productHue('Non'));
    expect(productHue('Sut 1 l')).toBeGreaterThanOrEqual(0);
    expect(productHue('Sut 1 l')).toBeLessThan(360);
  });
});
