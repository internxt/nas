import config from '@internxt/css-config';

export default {
  ...config,
  content: {
    relative: true,
    files: ['./index.html', './src/**/*.tsx', '../node_modules/@internxt/ui/dist/**/*.js'],
  },
};
