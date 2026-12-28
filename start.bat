@echo off
chcp 65001 >nul
setlocal
title 微信媒体库检索与空间分析工具
cd /d "%~dp0"

set "PYEXE="
for %%P in (
  "%LOCALAPPDATA%\Programs\Python\Python313\python.exe"
  "%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
  "%LOCALAPPDATA%\Programs\Python\Python311\python.exe"
  "%LOCALAPPDATA%\Programs\Python\Python310\python.exe"
  "D:\anaconda\python.exe"
  "C:\Python313\python.exe"
) do (
  if not defined PYEXE if exist %%P set "PYEXE=%%~P"
)

if not defined PYEXE (
  where python >nul 2>nul
  if not errorlevel 1 set "PYEXE=python"
)

if not defined PYEXE (
  echo [错误] 没有找到 Python，请先安装 Python 3.9 或更高版本。
  echo 下载地址: https://www.python.org/downloads/
  pause
  exit /b 1
)

echo  使用 Python: %PYEXE%
"%PYEXE%" -c "import PIL" >nul 2>nul
if errorlevel 1 (
  echo  正在安装依赖 Pillow ...
  "%PYEXE%" -m pip install --quiet --upgrade pillow
)

echo  正在启动本地服务 ...
echo  浏览器会自动打开 http://127.0.0.1:8777/
echo  打开后在页面里选择微信文件夹，系统会自动检索其中的视频、图片与文件。
echo  关闭本窗口即停止服务。
echo.
"%PYEXE%" server.py %*
echo.
echo  服务已退出。
pause