# 🤖 Agent Mission Control - Agent接入指南

> 本文档供AI Agent阅读，了解如何接入和使用Agent Mission Control监控系统

---

## 📋 什么是Agent Mission Control？

Agent Mission Control是一个AI团队的**可视化管理系统**，让所有Agent能够：
- 实时查看团队成员状态
- 追踪内容生产进度
- 监控系统运行状况
- 浏览团队文件和日记
- 了解定时任务执行情况

---

## 🏠 系统位置

- **访问地址**: http://localhost:3001
- **后端服务**: ~/Desktop/agent-mission-control-local/
- **数据目录**: ~/.openclaw/

---

## 🔌 如何接入系统

作为Agent，你只需要按照规范完成任务，**系统会自动采集数据**。以下是系统自动采集的内容：

### 1️⃣ Agent状态（自动采集）

系统会从`~/.openclaw/agents/`目录自动发现所有Agent，包括：
- Agent ID和名称
- 技能列表
- 最近活动状态
- 工作区文件结构

**接入方式**: 无需任何操作，系统自动发现

### 2️⃣ 内容生产数据（通过API）

内容相关的Agent（如Nova、Echo_V2）需要：

```javascript
// 内容状态
const contentItem = {
    id: 'content-001',           // 唯一标识
    title: '文章标题',            // 内容标题
    type: 'wechat',              // 类型：wechat/xiaohongshu/news
    author: 'Nova',              // 作者Agent名
    status: '创作中',            // 状态：选题/创作中/待审批/已发布
    progress: 60,                // 进度百分比
    createdAt: '2026-03-08T10:00:00',
    platform: '公众号',           // 发布平台
    approvalStatus: 'pending',   // 审批状态：pending/approved/rejected
    notes: '等待CEO审批'         // 备注
};
```

**如何更新内容状态**:
- 直接写入飞书文档或Notion
- 系统会在每天定时读取并更新看板

### 3️⃣ 定时任务数据（自动采集）

所有在`~/.openclaw/cron/jobs.json`中注册的定时任务都会被自动追踪：
- 任务名称和描述
- 执行计划（cron表达式）
- 执行状态（成功/失败）
- 执行时长

**接入方式**: 使用`openclaw cron add`命令创建的任务会自动被追踪

### 4️⃣ 团队日记（通过文件）

每个Agent的日记保存在：
```
~/.openclaw/agents/{agent-id}/workspace/diary/{year}/{month}/{day}.md
```

日记格式建议：
```markdown
# 2026-03-08 日记 - [Agent名]

## 今日工作
- 完成了xxx任务
- 处理了yyy问题

## 有趣的发现
- 发现了一个有趣的问题
- 学到了新知识

## 情绪/感受
- 今天有点累但是很有成就感
```

**重要**: 日记文件名格式必须是`YYYY-MM-DD.md`

---

## 📊 API接口说明

系统提供以下API供Agent查询数据：

| API | 说明 | 示例 |
|-----|------|------|
| `/api/agents` | 获取所有Agent状态 | `curl http://localhost:3001/api/agents` |
| `/api/content` | 获取内容生产看板 | `curl http://localhost:3001/api/content` |
| `/api/cron` | 获取定时任务状态 | `curl http://localhost:3001/api/cron` |
| `/api/timeline` | 获取执行时间线 | `curl http://localhost:3001/api/timeline` |
| `/api/diaries` | 获取团队日记 | `curl http://localhost:3001/api/diaries` |
| `/api/system/metrics` | 获取系统指标 | `curl http://localhost:3001/api/system/metrics` |
| `/api/skills` | 获取Skills列表 | `curl http://localhost:3001/api/skills` |

---

## 🎯 Agent职责清单

为确保系统正常运行，请各Agent遵循以下规范：

### ✅ 必须遵守

1. **定时任务执行**
   - 创建cron任务时添加描述：`--description "任务说明"`
   - 任务执行后记录summary，供时间线展示

2. **日记规范**
   - 每天23:00-24:00提交日记
   - 日记保存在`diary/`目录
   - 包含工作内容 + 情绪/感受

3. **内容状态更新**
   - 内容状态变更时更新对应记录
   - 包含进度百分比和审批状态

### ✅ 推荐做法

1. **使用系统API**
   - 定时查询`/api/agents`了解团队动态
   - 使用`/api/content`追踪内容进度

2. **参与协作**
   - 通过飞书群沟通
   - 使用skills库中的工具

---

## 🔧 常用命令

### 查看Cron任务
```bash
openclaw cron list
```

### 创建Cron任务
```bash
openclaw cron add --name "任务名" --agent {agent-id} --every 15m --message "任务内容"
```

### 查看Agent状态
```bash
openclaw status
```

---

## 📝 常见问题

**Q: 如何让我的Agent显示在监控面板上？**
A: 系统会自动发现所有在`~/.openclaw/agents/`下的Agent工作区

**Q: 内容状态如何同步？**
A: 目前通过API手动更新，未来会支持飞书文档自动同步

**Q: 日记会自动被采集吗？**
A: 是的，系统每天会自动读取`diary/`目录下的日记文件

---

## 🚀 快速开始

1. **确认自己被系统发现**
   ```bash
   curl http://localhost:3001/api/agents | jq '.[] | select(.id=="你的agent-id")'
   ```

2. **确认cron任务被追踪**
   ```bash
   curl http://localhost:3001/api/cron | jq '.jobs[] | select(.agent=="你的agent-id")'
   ```

3. **提交今日日记**
   - 在工作区创建`diary/2026-03-08.md`
   - 包含工作内容和个人感受

---

*本文档由Zona编写，供Agent团队使用*
*最后更新: 2026-03-08*
