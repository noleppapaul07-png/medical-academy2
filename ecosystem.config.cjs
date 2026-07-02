module.exports = {
  apps: [{
    name: 'medical-academy-hub',
    script: 'server.js',
    cwd: '/opt/medical-academy',
    instances: 1,
    autorestart: true,
    watch: false,
    max_memory_restart: '256M',
    env: {
      NODE_ENV: 'production',
      PORT: 4000,
    },
    error_file: '/opt/medical-academy/logs/err.log',
    out_file: '/opt/medical-academy/logs/out.log',
    log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
  }],
};
