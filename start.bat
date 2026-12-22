@echo off
cd /d "D:\work\Web App\FezuERP\Backend"
node -e "import('./src/server.js').catch(e => console.error(e))"
