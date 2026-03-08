# Agent Mission Control

AI团队可视化管理系统

## 功能
- 🤖 Agent状态监控
- 📊 内容生产看板
- 📅 执行时间线
- 📔 团队日记
- 📦 Skills库

## API接口

### 获取Agent状态
GET /api/agents

### 获取Skills列表
GET /api/skills

### 获取内容数据
GET /api/content

### 获取团队日记
GET /api/diary?start=YYYY-MM-DD&end=YYYY-MM-DD

### 获取Cron任务
GET /api/cron

## 页面结构
- index.html - 主页面
- server.js - 后端服务

## 启动
npm install
node server.js

## 端口
3001
