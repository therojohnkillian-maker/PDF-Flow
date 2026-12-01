/** @type {import('tailwindcss').Config} */
const v = (name) => `rgb(var(--${name}) / <alpha-value>)`;
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: v('bg'),
        surface: v('surface'),
        ink: v('ink'),
        muted: v('muted'),
        primary: v('primary'),
        onprimary: v('on-primary'),
        secondary: v('secondary'),
        accent: v('accent'),
        line: v('line'),
        sidebar: v('sidebar'),
        danger: v('danger'),
      },
      fontFamily: {
        serif: ['Literata', 'Georgia', 'Times New Roman', 'serif'],
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
      },
      borderRadius: { xl2: '14px' },
      boxShadow: {
        soft: '0 1px 2px rgb(24 60 50 / 0.06), 0 12px 32px -20px rgb(24 60 50 / 0.35)',
        cover: '0 10px 18px -10px rgb(24 60 50 / 0.55)',
      },
    },
  },
  plugins: [],
};
