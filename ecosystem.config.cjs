const os = require('os');
const hostname = os.hostname();

module.exports = {
  apps: [
    {
      name: 'nafri-backend-api',
      script: './dist/server.js',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '1G',
      log_date_format: 'YYYY-MM-DD HH:mm Z',
      error_file: `./pm2-logs/error-${hostname}.log`,
      out_file: `./pm2-logs/out-${hostname}.log`,
      log_file: `./pm2-logs/combined-${hostname}.log`,
      merge_logs: false,
    },
  ],
};
