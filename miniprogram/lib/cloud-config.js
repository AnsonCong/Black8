// 配置腾讯云开发「云托管」的环境和服务名。AppSecret、数据库密码只在服务端设置。
// env 留空可停用联机。local 为 true 时只允许开发版模拟器连接本机，不回退到云端。
module.exports = {
  env: 'prod-d9gpotwlt46f6bf24',
  service: 'springboot-a7bc',
  local: false,
  localPort: 8080,
  localActor: 'player1'
}
