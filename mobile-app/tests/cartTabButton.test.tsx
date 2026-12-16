import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { CartTabButton, cartCount } from '../src/navigation/CartTabButton';
import { ThemeProvider } from '../src/theme/ThemeContext';

test('the raised till button stays a named, selectable tab with the cart count on it', async () => {
  const onPress = jest.fn();
  const screen = await render(<ThemeProvider><CartTabButton count={3} onPress={onPress} aria-label="Savdo" aria-selected role="tab" /></ThemeProvider>);
  const tab = screen.getByLabelText('Savdo');
  expect(tab.props.role ?? tab.props.accessibilityRole).toBe('tab');
  expect(screen.getByText('Savdo')).toBeTruthy();
  expect(screen.getByText('3')).toBeTruthy();
  await fireEvent.press(tab);
  expect(onPress).toHaveBeenCalledTimes(1);
});

test('an empty cart shows no count; large and weighed amounts stay short', async () => {
  const screen = await render(<ThemeProvider><CartTabButton count={0} aria-label="Savdo" /></ThemeProvider>);
  expect(screen.queryByText('0')).toBeNull();
  expect(cartCount(120)).toBe('99+');
  expect(cartCount(1.5)).toBe('1.5');
  expect(cartCount(2.333)).toBe('2.33');
});
