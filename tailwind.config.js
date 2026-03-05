/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          green:  '#05a70a',
          red:    '#ff0000',
          dark:   '#0d0d0d',
          card:   '#141414',
          border: '#222222',
          muted:  '#555555',
        }
      }
    }
  },
  plugins: [],
}
