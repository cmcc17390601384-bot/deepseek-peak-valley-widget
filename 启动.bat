@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist "node_modules\electron\dist\electron.exe" (
  echo [1/2] 首次运行，正在安装依赖...
  call npm install --no-audit --no-fund || goto :err
)
echo [2/2] 启动 DeepSeek 峰谷终端...
set ELECTRON_DISABLE_SECURITY_WARNINGS=1
"node_modules\electron\dist\electron.exe" .
goto :eof
:err
echo 依赖安装失败，请检查网络或 Node.js 环境。
pause
