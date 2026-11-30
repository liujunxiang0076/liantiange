/** @type {import('tailwindcss').Config} */
// 设计令牌唯一来源（PRD 5.0 / ARCHITECTURE 8.1）
export default {
  content: ['./src/**/*.{astro,html,ts,tsx}'],
  theme: {
    // 间距只保留 4/8/16/24/32 刻度（覆盖默认，防止随手写 12px/20px）
    spacing: { 0: '0px', 1: '4px', 2: '8px', 4: '16px', 6: '24px', 8: '32px', px: '1px' },
    extend: {
      colors: {
        ink: '#0A0A0C',
        'ink-2': '#6D6D76',
        line: '#E4E4E7',
        surface: { DEFAULT: '#FFFFFF', 2: '#F7F7F8' },
        brand: { DEFAULT: '#4F46E5', press: '#4338CA', soft: '#EEF2FF' },
        correct: { DEFAULT: '#16A34A', soft: '#F0FDF4', line: '#BBF7D0' },
        wrong: { DEFAULT: '#DC2626', soft: '#FEF2F2', line: '#FECACA' },
      },
      borderRadius: { DEFAULT: '6px', control: '6px', card: '8px' },
      fontSize: {
        stem: ['17px', { lineHeight: '1.7' }],
        body: ['16px', { lineHeight: '1.7' }],
        aux: ['13px', { lineHeight: '1.5' }],
        tiny: ['12px', { lineHeight: '1.4' }],
        num: ['24px', { lineHeight: '1.15' }],
        numlg: ['34px', { lineHeight: '1.1' }],
      },
      maxWidth: { content: '720px', page: '1040px' },
      transitionDuration: {
        press: 'var(--dur-press)',
        tap: 'var(--dur-tap)',
        fade: 'var(--dur-fade)',
        judge: 'var(--dur-judge)',
        slide: 'var(--dur-slide)',
        count: 'var(--dur-count)',
        color: 'var(--dur-color)',
      },
      transitionTimingFunction: {
        out: 'cubic-bezier(0.2,0,0,1)',
        sheet: 'cubic-bezier(0.32,0.72,0,1)',
      },
      boxShadow: { soft: '0 1px 2px rgba(10,10,12,0.04)' },
      screens: { md: '769px', lg: '1100px' },
    },
  },
  plugins: [],
};
