/** Design system THOMAS MOBILITY — thèmes clair/sombre via variables CSS */
const v = (name) => `rgb(var(--${name}) / <alpha-value>)`;

module.exports = {
  content: ['./public/**/*.{html,js}', './views/**/*.html', './lib/**/*.js', '!./public/assets/styles.css'],
  theme: {
    extend: {
      colors: {
        // Couleurs de marque (fixes)
        'rouge-vif': '#E50914',
        primary: '#C0000C',
        'on-primary': '#FFFFFF',
        'argent-metallique': '#C0C0C0',
        ink: '#050505',
        snow: '#FFFFFF',
        success: '#16A34A',
        'on-success': '#FFFFFF',
        warning: '#D97706',
        'on-warning': '#050505',
        error: '#DE3730',
        'on-error': '#FFFFFF',
        // Couleurs dépendantes du thème
        'noir-profond': v('base'),
        surface: v('surface'),
        'surface-container-low': v('surface-low'),
        'surface-container': v('surface-mid'),
        'surface-container-high': v('surface-high'),
        'surface-container-highest': v('surface-highest'),
        'on-surface': v('text'),
        'on-surface-variant': v('text-muted'),
        outline: v('outline'),
        'outline-variant': v('line'),
        'on-primary-container': v('accent-soft'),
      },
      borderRadius: { sm: '4px', DEFAULT: '8px', md: '12px', lg: '16px', xl: '24px', '2xl': '32px', full: '9999px' },
      spacing: {
        'gutter-xs': '4px', 'gutter-sm': '8px', 'gutter-md': '16px', 'gutter-lg': '24px',
        'gutter-xl': '32px', section: '96px', 'section-sm': '64px', 'page-margin': '24px',
      },
      fontFamily: {
        display: ['"Alata"', 'sans-serif'],
        headline: ['"Alata"', 'sans-serif'],
        body: ['"Instrument Sans"', 'sans-serif'],
        mono: ['"Source Code Pro"', 'monospace'],
      },
      fontSize: {
        'display-xl': ['72px', { lineHeight: '76px', letterSpacing: '-1.5px', fontWeight: '400' }],
        'display-lg': ['52px', { lineHeight: '58px', letterSpacing: '-0.5px', fontWeight: '400' }],
        'display-lg-mobile': ['36px', { lineHeight: '40px', letterSpacing: '-0.25px', fontWeight: '400' }],
        'display-md': ['40px', { lineHeight: '46px', letterSpacing: '-0.25px', fontWeight: '400' }],
        'display-md-mobile': ['28px', { lineHeight: '34px', letterSpacing: '-0.2px', fontWeight: '400' }],
        'headline-lg': ['34px', { lineHeight: '40px', letterSpacing: '-0.2px', fontWeight: '400' }],
        'headline-lg-mobile': ['26px', { lineHeight: '32px', letterSpacing: '0px', fontWeight: '400' }],
        'headline-md': ['26px', { lineHeight: '32px', letterSpacing: '0px', fontWeight: '400' }],
        'headline-sm': ['20px', { lineHeight: '28px', letterSpacing: '0px', fontWeight: '400' }],
        'title-lg': ['18px', { lineHeight: '26px', letterSpacing: '0px', fontWeight: '600' }],
        'title-md': ['16px', { lineHeight: '24px', letterSpacing: '0px', fontWeight: '600' }],
        'body-lg': ['16px', { lineHeight: '26px', letterSpacing: '0px', fontWeight: '400' }],
        'body-md': ['14px', { lineHeight: '22px', letterSpacing: '0.1px', fontWeight: '400' }],
        'label-lg': ['14px', { lineHeight: '20px', letterSpacing: '0.2px', fontWeight: '600' }],
        'label-sm': ['12px', { lineHeight: '16px', letterSpacing: '0.4px', fontWeight: '500' }],
        'mono-md': ['14px', { lineHeight: '20px', letterSpacing: '0px', fontWeight: '600' }],
      },
      transitionDuration: { 'state-change': '150ms', 'surface-enter': '240ms', 'surface-exit': '160ms', slow: '700ms' },
      transitionTimingFunction: {
        'state-change': 'ease-out',
        'surface-enter': 'cubic-bezier(0.2, 0, 0, 1)',
        'surface-exit': 'cubic-bezier(0.3, 0, 1, 1)',
        out: 'cubic-bezier(0.16, 1, 0.3, 1)',
      },
      boxShadow: {
        glow: '0 0 0 1px rgb(229 9 20 / 0.35), 0 18px 50px -12px rgb(229 9 20 / 0.45)',
        lift: '0 24px 60px -20px rgb(0 0 0 / 0.55)',
      },
    },
  },
  plugins: [
    require('@tailwindcss/forms'),
    require('tailwindcss/plugin')(({ addVariant }) => { addVariant('light', 'html.light &'); }),
  ],
};
