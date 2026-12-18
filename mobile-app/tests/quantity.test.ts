import { parseQuantity, formatQuantity, showQuantity } from '../src/domain/quantity';
describe('Fractional stock quantity', () => {
  test.each([['0,125', 0.125], ['1.001', 1.001], ['12', 12]])('parses %s as %d', (input, output) => expect(parseQuantity(input)).toBe(output));
  test.each(['0', '-1', '1.0001', 'NaN', '1e3', '2..1'])('rejects %s', value => expect(() => parseQuantity(value)).toThrow());
  test('retains all three decimal places in display', () => expect(formatQuantity(0.125)).toBe('0,125'));
});
describe('Server quantities shown to people', () => {
  // The server sends "39.000" for 39 pieces; shown raw it read as thirty-nine thousand.
  test.each([['39.000', '39'], ['68.500', '68,5'], ['0.125', '0,125'], ['12650.000', '12\u00a0650'], [7, '7'], ['-2.000', '-2']])('shows %s as %s', (input, output) => expect(showQuantity(input)).toBe(output));
  test.each([['—', '—'], [null, ''], [undefined, ''], ['', '']])('leaves %s as it came', (input, output) => expect(showQuantity(input)).toBe(output));
});
