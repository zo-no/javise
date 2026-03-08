import express from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import os from 'os';
import { execSync, execFileSync } from 'child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(__dirname));
app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) {
        console.log(`[API] ${req.method} ${req.path}`);
    }
    next();
});

const OPENCLAW_DIR = path.join(process.env.HOME || '/Users/kualshown', '.openclaw');
const APPROVAL_DB_PATH = process.env.APPROVAL_DB_PATH || path.join(
    OPENCLAW_DIR,
    'agents',
    'mozi_e',
    'workspace',
    'projects',
    'dashboard',
    'approval_dashboard.db'
);

function normalizeApprovalStatus(status) {
    if (status === 'in-progress') return 'in_progress';
    return status;
}

function escapeSqlValue(value) {
    if (value === null || value === undefined) return 'NULL';
    if (typeof value === 'number') return String(value);
    return `'${String(value).replace(/'/g, "''")}'`;
}

function runSqlSelect(query) {
    const output = execFileSync(
        'sqlite3',
        ['-header', '-separator', '\t', APPROVAL_DB_PATH, query],
        { encoding: 'utf-8' }
    ).trim();

    if (!output) return [];
    const lines = output.split('\n');
    const headers = lines[0].split('\t');
    return lines.slice(1).map(line => {
        const cols = line.split('\t');
        const row = {};
        headers.forEach((header, index) => {
            row[header] = cols[index] ?? null;
        });
        return row;
    });
}

function runSqlExec(query) {
    execFileSync('sqlite3', [APPROVAL_DB_PATH, query], { encoding: 'utf-8' });
}

function getApprovalStatsLocal() {
    const rows = runSqlSelect(`
        SELECT status, COUNT(*) AS count
        FROM documents
        WHERE deleted_at IS NULL
        GROUP BY status
    `);
    const map = Object.fromEntries(rows.map(r => [r.status, Number(r.count || 0)]));
    return {
        pending: map.pending || 0,
        approved: map.approved || 0,
        in_progress: map.in_progress || 0,
        rejected: map.rejected || 0
    };
}

function getCronJobs() {
    try {
        const jobsPath = path.join(OPENCLAW_DIR, 'cron', 'jobs.json');
        if (fs.existsSync(jobsPath)) {
            const data = JSON.parse(fs.readFileSync(jobsPath, 'utf-8'));
            return data.jobs || [];
        }
    } catch (e) {}
    return [];
}

function getRecentActivities() {
    const activities = [];
    const runsDir = path.join(OPENCLAW_DIR, 'cron', 'runs');
    const jobs = getCronJobs();
    
    if (fs.existsSync(runsDir)) {
        try {
            const files = fs.readdirSync(runsDir)
                .filter(f => f.endsWith('.jsonl'))
                .sort((a, b) => {
                    const statA = fs.statSync(path.join(runsDir, a));
                    const statB = fs.statSync(path.join(runsDir, b));
                    return statB.mtimeMs - statA.mtimeMs;
                })
                .slice(0, 10);
            
            files.forEach(file => {
                try {
                    const content = fs.readFileSync(path.join(runsDir, file), 'utf-8');
                    const lines = content.trim().split('\n').filter(l => l.trim());
                    if (lines.length > 0) {
                        for (let i = lines.length - 1; i >= 0; i--) {
                            try {
                                const lastLine = JSON.parse(lines[i]);
                                const job = jobs.find(j => j.id === lastLine.jobId);
                                activities.push({
                                    name: job?.name || lastLine.jobId || 'Unknown',
                                    agent: job?.agentId || 'unknown',
                                    summary: (lastLine.summary || '').substring(0, 100),
                                    duration: lastLine.durationMs ? `${(lastLine.durationMs / 1000).toFixed(1)}s` : null,
                                    status: lastLine.status || 'ok',
                                    time: lastLine.runAtMs ? new Date(lastLine.runAtMs).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : null
                                });
                                break;
                            } catch {}
                        }
                    }
                } catch {}
            });
        } catch {}
    }
    return activities;
}

function getTimeline() {
    const timeline = [];
    const runsDir = path.join(OPENCLAW_DIR, 'cron', 'runs');
    const jobs = getCronJobs();
    
    if (fs.existsSync(runsDir)) {
        try {
            const files = fs.readdirSync(runsDir)
                .filter(f => f.endsWith('.jsonl'))
                .sort((a, b) => {
                    const statA = fs.statSync(path.join(runsDir, a));
                    const statB = fs.statSync(path.join(runsDir, b));
                    return statB.mtimeMs - statA.mtimeMs;
                })
                .slice(0, 5);
            
            for (const file of files) {
                try {
                    const content = fs.readFileSync(path.join(runsDir, file), 'utf-8');
                    const lines = content.trim().split('\n').filter(l => l.trim());
                    
                    for (const line of lines) {
                        try {
                            const entry = JSON.parse(line);
                            const job = jobs.find(j => j.id === entry.jobId);
                            
                            timeline.push({
                                id: entry.jobId || file,
                                name: job?.name || entry.jobId || 'Unknown',
                                agent: job?.agentId || entry.sessionKey?.split(':')?.[1] || 'unknown',
                                status: entry.status || 'unknown',
                                time: entry.runAtMs ? new Date(entry.runAtMs).toLocaleString('zh-CN') : null,
                                duration: entry.durationMs ? `${(entry.durationMs / 1000).toFixed(1)}s` : null,
                                summary: (entry.summary || '').substring(0, 80),
                            });
                        } catch {}
                    }
                } catch {}
            }
        } catch {}
    }
    
    timeline.sort((a, b) => {
        if (!a.time) return 1;
        if (!b.time) return -1;
        return new Date(b.time) - new Date(a.time);
    });
    
    return timeline.slice(0, 50);
}

// Get skill details from SKILL.md
function getSkillDetails(agentId, skillName) {
    try {
        const skillPath = path.join(OPENCLAW_DIR, 'agents', agentId, 'workspace', 'skills', skillName, 'SKILL.md');
        if (fs.existsSync(skillPath)) {
            const content = fs.readFileSync(skillPath, 'utf-8');
            // Extract description from SKILL.md
            const descMatch = content.match(/## (.*?)(?:\n|$)/);
            const desc = descMatch ? descMatch[1] : skillName;
            // Get first paragraph as brief description
            const briefMatch = content.match(/(?:^|\n\n)([^#\n](?:(?!##).)*)/);
            const brief = briefMatch ? briefMatch[1].trim().substring(0, 200) : '暂无描述';
            
            return {
                name: skillName,
                description: brief,
                fullDescription: desc,
                hasReadme: true
            };
        }
    } catch (e) {
        console.error('Error reading skill:', e);
    }
    return {
        name: skillName,
        description: '暂无描述',
        fullDescription: skillName,
        hasReadme: false
    };
}

// Get all skills with details
function getAllSkills() {
    const agentsList = [
        { id: 'main', name: 'Zona' },
        { id: 'instructor', name: 'Orion' },
        { id: 'life-planner', name: 'Zeno' },
        { id: 'news-broadcaster', name: 'Echo' },
        { id: 'content-publisher', name: 'Nova' },
        { id: 'mozi_e', name: '墨子' },
        { id: 'quant', name: 'Quant' },
    ];
    
    const allSkills = [];
    
    agentsList.forEach(agent => {
        try {
            const skillPath = path.join(OPENCLAW_DIR, 'agents', agent.id, 'workspace', 'skills');
            if (fs.existsSync(skillPath)) {
                const skills = fs.readdirSync(skillPath);
                skills.forEach(skill => {
                    const details = getSkillDetails(agent.id, skill);
                    allSkills.push({
                        ...details,
                        agentId: agent.id,
                        agentName: agent.name
                    });
                });
            }
        } catch {}
    });
    
    return allSkills;
}

// Get system monitoring data
function getSystemMetrics() {
    // CPU usage
    const cpus = os.cpus();
    const totalCpu = cpus.length;
    const cpuUsage = os.loadavg()[0] / totalCpu * 100; // 1 minute load average
    
    // Memory usage
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    const memPercent = (usedMem / totalMem) * 100;
    
    // Disk usage
    let diskTotal = 0;
    let diskFree = 0;
    let diskPercent = 0;
    
    try {
        // Try to get disk stats using df command
        const output = execSync('df -k /').toString();
        const lines = output.split('\n');
        if (lines.length > 1) {
            const parts = lines[1].split(/\s+/);
            if (parts.length >= 5) {
                diskTotal = parseInt(parts[1]) * 1024;
                diskFree = parseInt(parts[3]) * 1024;
                diskPercent = ((diskTotal - diskFree) / diskTotal) * 100;
            }
        }
    } catch (e) {
        // Use fallback values
        diskTotal = 100 * 1024 * 1024 * 1024; // 100GB default
        diskFree = 30 * 1024 * 1024 * 1024; // 30GB free
        diskPercent = 70;
    }
    
    // Get active agents
    const agentsDir = path.join(OPENCLAW_DIR, 'agents');
    let activeAgents = 0;
    let totalAgents = 0;
    let subAgents = 0;
    
    try {
        if (fs.existsSync(agentsDir)) {
            const agents = fs.readdirSync(agentsDir);
            totalAgents = agents.length;
            
            // Check for recent activity (last 30 minutes)
            const THIRTY_MIN = 30 * 60 * 1000;
            const now = Date.now();
            
            agents.forEach(agentId => {
                try {
                    const memoryDir = path.join(agentsDir, agentId, 'workspace', 'memory');
                    if (fs.existsSync(memoryDir)) {
                        const files = fs.readdirSync(memoryDir);
                        const today = new Date().toISOString().split('T')[0];
                        const todayFile = path.join(memoryDir, `${today}.md`);
                        
                        if (fs.existsSync(todayFile)) {
                            const stat = fs.statSync(todayFile);
                            if (now - stat.mtimeMs < THIRTY_MIN) {
                                activeAgents++;
                            }
                        }
                    }
                } catch (e) {}
            });
        }
    } catch (e) {}
    
    // Get subagent count (check sessions)
    try {
        const sessionsPath = path.join(OPENCLAW_DIR, 'sessions.json');
        if (fs.existsSync(sessionsPath)) {
            const sessions = JSON.parse(fs.readFileSync(sessionsPath, 'utf-8'));
            subAgents = Object.values(sessions).filter(s => s.type === 'subagent').length;
        }
    } catch (e) {}
    
    // Get token usage (placeholder - would need actual tracking)
    const tokenUsage = {
        today: Math.floor(Math.random() * 10000) + 5000,
        total: Math.floor(Math.random() * 100000) + 50000
    };
    
    return {
        cpu: {
            usage: cpuUsage.toFixed(1),
            cores: totalCpu,
            load: os.loadavg().map(l => l.toFixed(2))
        },
        memory: {
            total: (totalMem / 1024 / 1024 / 1024).toFixed(2),
            used: (usedMem / 1024 / 1024 / 1024).toFixed(2),
            free: (freeMem / 1024 / 1024 / 1024).toFixed(2),
            percent: memPercent.toFixed(1)
        },
        disk: {
            total: (diskTotal / 1024 / 1024 / 1024).toFixed(2),
            free: (diskFree / 1024 / 1024 / 1024).toFixed(2),
            used: ((diskTotal - diskFree) / 1024 / 1024 / 1024).toFixed(2),
            percent: diskPercent.toFixed(1)
        },
        agents: {
            total: totalAgents,
            active: activeAgents,
            idle: totalAgents - activeAgents,
            subAgents: subAgents
        },
        tokens: tokenUsage,
        uptime: os.uptime(),
        hostname: os.hostname(),
        platform: os.platform(),
        arch: os.arch()
    };
}

// Get file system structure for agents
function getAgentFileStructure() {
    const agentsList = [
        { id: 'main', name: 'Zona' },
        { id: 'instructor', name: 'Orion' },
        { id: 'life-planner', name: 'Zeno' },
        { id: 'news-broadcaster', name: 'Echo' },
        { id: 'content-publisher', name: 'Nova' },
        { id: 'mozi_e', name: '墨子' },
        { id: 'quant', name: 'Quant' },
    ];
    
    const result = [];
    
    agentsList.forEach(agent => {
        try {
            const agentPath = path.join(OPENCLAW_DIR, 'agents', agent.id, 'workspace');
            if (!fs.existsSync(agentPath)) {
                result.push({
                    agentId: agent.id,
                    agentName: agent.name,
                    exists: false,
                    message: 'Workspace not found'
                });
                return;
            }
            
            const structure = {
                agentId: agent.id,
                agentName: agent.name,
                path: agentPath,
                exists: true,
                directories: [],
                files: [],
                stats: {
                    totalFiles: 0,
                    totalDirs: 0,
                    totalSize: 0,
                    lastModified: null
                }
            };
            
            // Scan directory structure
            function scanDir(dirPath, depth = 0) {
                if (depth > 3) return; // Limit depth to avoid too much recursion
                
                try {
                    const items = fs.readdirSync(dirPath);
                    
                    items.forEach(item => {
                        const itemPath = path.join(dirPath, item);
                        const stat = fs.statSync(itemPath);
                        const relativePath = path.relative(agentPath, itemPath);
                        
                        if (stat.isDirectory()) {
                            structure.directories.push({
                                name: item,
                                path: relativePath,
                                depth: depth,
                                size: 0,
                                fileCount: 0,
                                modified: stat.mtimeMs
                            });
                            
                            // Recursively scan important directories
                            if (item === 'docs' || item === 'skills' || item === 'memory' || depth === 0) {
                                scanDir(itemPath, depth + 1);
                            }
                            
                            structure.stats.totalDirs++;
                        } else {
                            structure.files.push({
                                name: item,
                                path: relativePath,
                                size: stat.size,
                                modified: stat.mtimeMs,
                                extension: path.extname(item)
                            });
                            
                            structure.stats.totalFiles++;
                            structure.stats.totalSize += stat.size;
                            
                            if (!structure.stats.lastModified || stat.mtimeMs > structure.stats.lastModified) {
                                structure.stats.lastModified = stat.mtimeMs;
                            }
                        }
                    });
                } catch (err) {
                    console.error(`Error scanning ${dirPath}:`, err);
                }
            }
            
            scanDir(agentPath);
            
            // Format sizes
            structure.stats.totalSizeFormatted = formatBytes(structure.stats.totalSize);
            structure.stats.lastModifiedFormatted = structure.stats.lastModified ? 
                new Date(structure.stats.lastModified).toLocaleString('zh-CN') : '未知';
            
            // Get key files
            structure.keyFiles = structure.files
                .filter(f => f.name === 'AGENTS.md' || f.name === 'SOUL.md' || f.name === 'USER.md' || 
                           f.name === 'MEMORY.md' || f.name === 'TOOLS.md' || f.name === 'IDENTITY.md' ||
                           f.name.includes('SKILL.md'))
                .slice(0, 20);
            
            result.push(structure);
        } catch (err) {
            result.push({
                agentId: agent.id,
                agentName: agent.name,
                exists: false,
                error: err.message
            });
        }
    });
    
    return result;
}

function formatBytes(bytes) {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

// Get file content
function getFileContent(agentId, filePath) {
    try {
        const fullPath = path.join(OPENCLAW_DIR, 'agents', agentId, 'workspace', filePath);
        if (!fs.existsSync(fullPath)) {
            return { error: 'File not found' };
        }
        
        const stat = fs.statSync(fullPath);
        if (stat.size > 10 * 1024 * 1024) { // 10MB limit
            return { error: 'File too large (>10MB)' };
        }
        
        const content = fs.readFileSync(fullPath, 'utf-8');
        const extension = path.extname(filePath).toLowerCase();
        
        return {
            content: content,
            size: stat.size,
            sizeFormatted: formatBytes(stat.size),
            modified: stat.mtimeMs,
            modifiedFormatted: new Date(stat.mtimeMs).toLocaleString('zh-CN'),
            extension: extension,
            isText: isTextFile(extension)
        };
    } catch (err) {
        return { error: err.message };
    }
}

function isTextFile(extension) {
    const textExtensions = ['.txt', '.md', '.js', '.json', '.html', '.css', '.py', '.java', '.c', '.cpp', '.h', '.hpp', '.xml', '.yaml', '.yml', '.ini', '.conf', '.sh', '.bash', '.zsh', '.csv', '.log'];
    return textExtensions.includes(extension);
}

// Get all agent diaries
function getAllDiaries() {
    const agentsList = [
        { id: 'main', name: 'Zona', emoji: '🐱‍🚀' },
        { id: 'news-broadcaster', name: 'Echo', emoji: '📰' },
        { id: 'content-publisher', name: 'Nova', emoji: '✍️' },
        { id: 'life-planner', name: 'Zeno', emoji: '📅' },
        { id: 'instructor', name: 'Orion', emoji: '🎓' },
        { id: 'mozi_e', name: '墨子', emoji: '💻' },
    ];
    
    const diaries = [];
    const currentYear = '2026';
    
    agentsList.forEach(agent => {
        try {
            const diaryDir = path.join(OPENCLAW_DIR, 'agents', agent.id, 'workspace', 'diary', currentYear);
            if (fs.existsSync(diaryDir)) {
                const files = fs.readdirSync(diaryDir);
                
                files.forEach(file => {
                    const isWorkDiary = file.startsWith('work-');
                    const type = isWorkDiary ? 'work' : 'emotion';
                    const typeEmoji = isWorkDiary ? '💼' : '💭';
                    
                    // Extract date from filename
                    const dateMatch = file.match(/(\d{4}-\d{2}-\d{2})/);
                    if (dateMatch) {
                        const date = dateMatch[1];
                        
                        try {
                            const filePath = path.join(diaryDir, file);
                            const content = fs.readFileSync(filePath, 'utf-8');
                            // Get first 150 chars as preview
                            const preview = content.substring(0, 150).replace(/[#*\n]/g, ' ').trim() + '...';
                            
                            // Get file modification time
                            const stat = fs.statSync(filePath);
                            
                            diaries.push({
                                agentId: agent.id,
                                agentName: agent.name,
                                agentEmoji: agent.emoji,
                                date: date,
                                type: type,
                                typeEmoji: typeEmoji,
                                preview: preview,
                                fullContent: content,
                                timestamp: stat.mtimeMs
                            });
                        } catch (e) {
                            console.error('Error reading diary:', file, e);
                        }
                    }
                });
            }
        } catch (e) {
            console.error('Error reading diary dir for agent:', agent.id, e);
        }
    });
    
    // Sort by timestamp descending (newest first)
    diaries.sort((a, b) => b.timestamp - a.timestamp);
    
    return diaries;
}

app.get('/api/agents', (req, res) => {
    const activities = getRecentActivities();
    const agentsList = [
        { id: 'main', name: 'Zona', emoji: '🐱‍🚀', desc: '船长助理 + Agent HR主管' },
        { id: 'instructor', name: 'Orion', emoji: '🎓', desc: '教官 - 技能训练' },
        { id: 'life-planner', name: 'Zeno', emoji: '📅', desc: '生活规划师' },
        { id: 'news-broadcaster', name: 'Echo', emoji: '📰', desc: '信息搜集官' },
        { id: 'content-publisher', name: 'Nova', emoji: '✍️', desc: '内容发布官' },
        { id: 'mozi_e', name: '墨子', emoji: '💻', desc: '技术专家' },
        { id: 'quant', name: 'Quant', emoji: '📊', desc: '量化分析师' },
    ];
    
    const now = Date.now();
    const THIRTY_MIN = 30 * 60 * 1000;
    
    agentsList.forEach(agent => {
        // Get skills with details
        try {
            const skillPath = path.join(OPENCLAW_DIR, 'agents', agent.id, 'workspace', 'skills');
            if (fs.existsSync(skillPath)) {
                const skills = fs.readdirSync(skillPath);
                agent.skills = skills.map(s => {
                    const details = getSkillDetails(agent.id, s);
                    return details.name; // Just return name for list
                });
                agent.skillDetails = skills.map(s => getSkillDetails(agent.id, s));
            } else {
                agent.skills = [];
                agent.skillDetails = [];
            }
        } catch {
            agent.skills = [];
            agent.skillDetails = [];
        }
        
        // Determine status
        const agentActivities = activities.filter(a => a.agent === agent.id);
        const hasRecent = agentActivities.some(a => {
            if (!a.time) return false;
            const [h, m] = a.time.split(':').map(Number);
            const taskTime = new Date();
            taskTime.setHours(h, m, 0, 0);
            return (now - taskTime.getTime()) < THIRTY_MIN;
        });
        
        agent.status = hasRecent ? 'working' : 'idle';
        agent.lastTask = agentActivities[0]?.name || null;
    });
    
    res.json(agentsList);
});

// 获取Agent当前任务列表
app.get('/api/agents/tasks', (req, res) => {
    const agentsList = [
        { id: 'main', name: 'Zona', emoji: '🐱🚀' },
        { id: 'instructor', name: 'Orion', emoji: '🎓' },
        { id: 'life-planner', name: 'Zeno', emoji: '📅' },
        { id: 'news-broadcaster', name: 'Echo', emoji: '📰' },
        { id: 'content-publisher', name: 'Nova', emoji: '✍️' },
        { id: 'mozi_e', name: '墨子', emoji: '💻' },
        { id: 'quant', name: 'Quant', emoji: '📊' },
    ];
    
    const now = Date.now();
    const THIRTY_MIN = 30 * 60 * 1000;
    const FIVE_MIN = 5 * 60 * 1000;
    
    const tasks = [];
    
    // 获取并行限制配置
    let maxConcurrent = 4;
    let subagentsMaxConcurrent = 12;
    try {
        const configPath = path.join(OPENCLAW_DIR, 'openclaw.json');
        if (fs.existsSync(configPath)) {
            const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
            maxConcurrent = config?.agents?.defaults?.maxConcurrent || 4;
            subagentsMaxConcurrent = config?.agents?.defaults?.subagents?.maxConcurrent || 12;
        }
    } catch (e) {}
    
    // 获取每个agent的当前任务状态
    agentsList.forEach(agent => {
        let currentTask = null;
        let status = 'idle';
        
        // 检查最近的memory文件
        try {
            const memoryDir = path.join(OPENCLAW_DIR, 'agents', agent.id, 'workspace', 'memory');
            if (fs.existsSync(memoryDir)) {
                const files = fs.readdirSync(memoryDir);
                const today = new Date().toISOString().split('T')[0];
                const yesterday = new Date(Date.now() - 86400000).toISOString().split('T')[0];
                
                for (const file of [today, yesterday]) {
                    const filePath = path.join(memoryDir, `${file}.md`);
                    if (fs.existsSync(filePath)) {
                        const stat = fs.statSync(filePath);
                        const recentTime = now - stat.mtimeMs;
                        
                        // 如果最近5分钟有活动，认为是active
                        if (recentTime < FIVE_MIN) {
                            status = 'active';
                            currentTask = '处理中...';
                            break;
                        } else if (recentTime < THIRTY_MIN) {
                            status = 'busy';
                            currentTask = '近期活动';
                        }
                    }
                }
            }
        } catch (e) {}
        
        // 检查最近的活动记录
        try {
            const cronRunsDir = path.join(OPENCLAW_DIR, 'cron', 'runs');
            if (fs.existsSync(cronRunsDir)) {
                const files = fs.readdirSync(cronRunsDir)
                    .filter(f => f.endsWith('.jsonl'))
                    .sort((a, b) => {
                        const statA = fs.statSync(path.join(cronRunsDir, a));
                        const statB = fs.statSync(path.join(cronRunsDir, b));
                        return statB.mtimeMs - statA.mtimeMs;
                    })
                    .slice(0, 5);
                
                for (const file of files) {
                    try {
                        const content = fs.readFileSync(path.join(cronRunsDir, file), 'utf-8');
                        const lines = content.trim().split('\n').filter(l => l.trim());
                        if (lines.length > 0) {
                            const lastLine = JSON.parse(lines[lines.length - 1]);
                            if (lastLine.agentId === agent.id || lastLine.sessionKey?.includes(agent.id)) {
                                if (lastLine.status === 'running' || lastLine.status === 'active') {
                                    status = 'running';
                                    currentTask = lastLine.summary || lastLine.jobId || '运行中';
                                }
                                break;
                            }
                        }
                    } catch {}
                }
            }
        } catch (e) {}
        
        // 获取subagent数量
        let subagentCount = 0;
        try {
            const subagentsDir = path.join(OPENCLAW_DIR, 'subagents');
            if (fs.existsSync(subagentsDir)) {
                const files = fs.readdirSync(subagentsDir);
                subagentCount = files.filter(f => f.includes(agent.id) || f.startsWith(agent.id + ':')).length;
            }
        } catch (e) {}
        
        tasks.push({
            agentId: agent.id,
            agentName: agent.name,
            agentEmoji: agent.emoji,
            status: status,
            currentTask: currentTask,
            subagentCount: subagentCount,
            lastUpdated: new Date().toISOString()
        });
    });
    
    // 计算活跃任务数量
    const activeTasks = tasks.filter(t => t.status === 'active' || t.status === 'running').length;
    const busyTasks = tasks.filter(t => t.status === 'busy').length;
    
    res.json({
        maxConcurrent: maxConcurrent,
        subagentsMaxConcurrent: subagentsMaxConcurrent,
        current: {
            active: activeTasks,
            busy: busyTasks,
            idle: tasks.length - activeTasks - busyTasks
        },
        tasks: tasks
    });
});

app.get('/api/timeline', (req, res) => {
    res.json(getTimeline());
});

app.get('/api/skills', (req, res) => {
    res.json(getAllSkills());
});

app.get('/api/skills/:agentId/:skillName', (req, res) => {
    const { agentId, skillName } = req.params;
    const details = getSkillDetails(agentId, skillName);
    res.json(details);
});

app.get('/api/health', (req, res) => {
    // Check gateway status
    let gatewayStatus = 'unknown';
    try {
        const gatewayPath = path.join(OPENCLAW_DIR, 'gateway.pid');
        if (fs.existsSync(gatewayPath)) {
            gatewayStatus = 'running';
        }
    } catch {}
    
    res.json({ 
        status: 'ok', 
        time: new Date().toISOString(),
        gateway: gatewayStatus,
        uptime: process.uptime()
    });
});

app.get('/api/diaries', (req, res) => {
    res.json(getAllDiaries());
});

// System monitoring API
app.get('/api/system/metrics', (req, res) => {
    res.json(getSystemMetrics());
});

// File system API
app.get('/api/files/structure', (req, res) => {
    res.json(getAgentFileStructure());
});

app.get('/api/files/content', (req, res) => {
    const { agentId, path: filePath } = req.query;
    if (!agentId || !filePath) {
        return res.status(400).json({ error: 'Missing agentId or path parameter' });
    }
    res.json(getFileContent(agentId, filePath));
});

// Content production board API
app.get('/api/content', (req, res) => {
    res.json(getContentProductionData());
});

// Cron jobs API
app.get('/api/cron', (req, res) => {
    res.json(getCronJobsData());
});

// Approval dashboard proxy APIs
app.get('/api/approval/health', async (req, res) => {
    try {
        if (!fs.existsSync(APPROVAL_DB_PATH)) {
            throw new Error(`数据库不存在: ${APPROVAL_DB_PATH}`);
        }
        runSqlSelect('SELECT 1 AS healthy');
        res.json({
            connected: true,
            source: 'sqlite',
            dbPath: APPROVAL_DB_PATH,
            timestamp: new Date().toISOString()
        });
    } catch (error) {
        res.status(502).json({
            connected: false,
            source: 'sqlite',
            error: `审批服务不可用: ${error.message}`
        });
    }
});

app.get('/api/approval/stats', async (req, res) => {
    try {
        const stats = getApprovalStatsLocal();
        res.json(stats);
    } catch (error) {
        res.status(502).json({ error: `获取审批统计失败: ${error.message}` });
    }
});

app.get('/api/approval/documents', async (req, res) => {
    try {
        const status = normalizeApprovalStatus(req.query.status || 'all');
        const statusClause = status && status !== 'all'
            ? ` AND d.status = ${escapeSqlValue(status)}`
            : '';
        const docs = runSqlSelect(`
            SELECT d.*, u.name AS author_name, u.role AS author_role
            FROM documents d
            JOIN users u ON d.author_id = u.id
            WHERE d.deleted_at IS NULL
            AND u.status = 'active'
            ${statusClause}
            ORDER BY d.submit_time DESC
        `);
        res.json(docs);
    } catch (error) {
        res.status(502).json({ error: `获取审批文档失败: ${error.message}` });
    }
});

app.get('/api/approval/documents/:id', async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isFinite(id)) {
            return res.status(400).json({ error: '无效文档ID' });
        }

        const rows = runSqlSelect(`
            SELECT d.*, u.name AS author_name, u.role AS author_role
            FROM documents d
            JOIN users u ON d.author_id = u.id
            WHERE d.id = ${escapeSqlValue(id)} AND d.deleted_at IS NULL
            LIMIT 1
        `);
        if (!rows.length) {
            return res.status(404).json({ error: '文档不存在' });
        }

        const history = runSqlSelect(`
            SELECT *
            FROM approval_history
            WHERE document_id = ${escapeSqlValue(id)}
            ORDER BY created_at DESC
        `);
        const detail = { ...rows[0], history };
        res.json(detail);
    } catch (error) {
        res.status(502).json({ error: `获取审批详情失败: ${error.message}` });
    }
});

app.post('/api/approval/documents/:id/approve', async (req, res) => {
    try {
        const id = Number(req.params.id);
        const { action, comment = '', userId = 1 } = req.body || {};
        if (!Number.isFinite(id)) {
            return res.status(400).json({ error: '无效文档ID' });
        }
        if (!['approve', 'reject'].includes(action)) {
            return res.status(400).json({ error: '无效的操作类型' });
        }

        const currentRows = runSqlSelect(`
            SELECT status FROM documents WHERE id = ${escapeSqlValue(id)} LIMIT 1
        `);
        if (!currentRows.length) {
            return res.status(404).json({ error: '文档不存在' });
        }

        const oldStatus = currentRows[0].status;
        const newStatus = action === 'approve' ? 'approved' : 'rejected';
        const now = new Date().toISOString();

        runSqlExec(`
            BEGIN TRANSACTION;
            UPDATE documents
            SET status = ${escapeSqlValue(newStatus)},
                approver_id = ${escapeSqlValue(Number(userId))},
                approval_time = ${escapeSqlValue(now)},
                approval_comment = ${escapeSqlValue(comment)}
            WHERE id = ${escapeSqlValue(id)};

            INSERT INTO approval_history (document_id, user_id, action, comment, old_status, new_status, created_at)
            VALUES (
                ${escapeSqlValue(id)},
                ${escapeSqlValue(Number(userId))},
                ${escapeSqlValue(action)},
                ${escapeSqlValue(comment)},
                ${escapeSqlValue(oldStatus)},
                ${escapeSqlValue(newStatus)},
                ${escapeSqlValue(now)}
            );
            COMMIT;
        `);

        res.json({
            success: true,
            message: `文档已${action === 'approve' ? '通过' : '驳回'}`,
            documentId: id,
            newStatus
        });
    } catch (error) {
        res.status(502).json({ error: `提交审批操作失败: ${error.message}` });
    }
});

app.get('/api/approval/milestones', async (req, res) => {
    try {
        const milestones = runSqlSelect(`
            SELECT *
            FROM milestones
            ORDER BY order_index ASC
        `);
        res.json(milestones);
    } catch (error) {
        res.status(502).json({ error: `获取里程碑失败: ${error.message}` });
    }
});

app.get('/api/approval/overview', async (req, res) => {
    try {
        const stats = getApprovalStatsLocal();
        const pendingDocs = runSqlSelect(`
            SELECT d.*, u.name AS author_name, u.role AS author_role
            FROM documents d
            JOIN users u ON d.author_id = u.id
            WHERE d.deleted_at IS NULL
            AND d.status = 'pending'
            AND u.status = 'active'
            ORDER BY d.submit_time DESC
            LIMIT 12
        `);
        const milestones = runSqlSelect(`
            SELECT *
            FROM milestones
            ORDER BY order_index ASC
        `);

        res.json({
            stats,
            pendingDocs: Array.isArray(pendingDocs) ? pendingDocs : [],
            milestones: Array.isArray(milestones) ? milestones : [],
            source: 'sqlite',
            updatedAt: new Date().toISOString()
        });
    } catch (error) {
        res.status(502).json({ error: `获取审批总览失败: ${error.message}` });
    }
});

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

// Content production data function
function getContentProductionData() {
    // This would ideally read from actual content production databases
    // For now, return mock data with realistic content production pipeline
    
    const contentItems = [
        {
            id: 'content-001',
            title: 'AI Agent团队协作最佳实践',
            type: 'wechat',
            author: 'Nova',
            status: '选题',
            progress: 20,
            createdAt: '2026-03-07T10:00:00',
            dueDate: '2026-03-10T20:00:00',
            platform: '公众号',
            targetAudience: 'AI开发者',
            approvalStatus: 'pending',
            notes: '等待CEO审批'
        },
        {
            id: 'content-002',
            title: 'OpenClaw实战指南：从零搭建AI助手',
            type: 'wechat',
            author: 'Nova',
            status: '创作中',
            progress: 60,
            createdAt: '2026-03-06T14:30:00',
            dueDate: '2026-03-08T20:00:00',
            platform: '公众号',
            targetAudience: '技术爱好者',
            approvalStatus: 'approved',
            notes: '已通过审批，正在创作'
        },
        {
            id: 'content-003',
            title: '小红书：AI绘图工具测评',
            type: 'xiaohongshu',
            author: 'Nova',
            status: '已发布',
            progress: 100,
            createdAt: '2026-03-05T09:00:00',
            publishedAt: '2026-03-05T20:00:00',
            platform: '小红书',
            targetAudience: '设计爱好者',
            approvalStatus: 'approved',
            notes: '发布成功，浏览量1200+'
        },
        {
            id: 'content-004',
            title: '高效学习：AI如何改变知识管理',
            type: 'wechat',
            author: 'Nova',
            status: '待审批',
            progress: 80,
            createdAt: '2026-03-08T11:00:00',
            dueDate: '2026-03-09T20:00:00',
            platform: '公众号',
            targetAudience: '学生/职场人',
            approvalStatus: 'pending',
            notes: '创作完成，等待审批'
        },
        {
            id: 'content-005',
            title: 'AI新闻速递：最新行业动态',
            type: 'news',
            author: 'Echo_V2',
            status: '已发布',
            progress: 100,
            createdAt: '2026-03-08T08:00:00',
            publishedAt: '2026-03-08T13:00:00',
            platform: '飞书群',
            targetAudience: '团队成员',
            approvalStatus: 'auto',
            notes: '自动推送，无需审批'
        }
    ];
    
    // Statistics
    const stats = {
        total: contentItems.length,
        byStatus: {
            选题: contentItems.filter(item => item.status === '选题').length,
            创作中: contentItems.filter(item => item.status === '创作中').length,
            待审批: contentItems.filter(item => item.status === '待审批').length,
            已发布: contentItems.filter(item => item.status === '已发布').length
        },
        byPlatform: {
            公众号: contentItems.filter(item => item.platform === '公众号').length,
            小红书: contentItems.filter(item => item.platform === '小红书').length,
            飞书群: contentItems.filter(item => item.platform === '飞书群').length
        },
        weeklyGoal: {
            wechat: 2,  // 每周2篇公众号文章
            xiaohongshu: 7,  // 每天1篇小红书
            completedWechat: 1,
            completedXiaohongshu: 3
        },
        approvalRate: '75%',
        averagePublishTime: '2.5天'
    };
    
    return {
        items: contentItems,
        stats: stats,
        lastUpdated: new Date().toISOString(),
        nextDeadline: '2026-03-08T20:00:00',  // 今晚8点的小红书发布
        upcomingTasks: [
            { time: '08:00', task: 'AI新闻收集(Echo_V2)', agent: 'Echo_V2' },
            { time: '12:00', task: '审批提醒(Zona)', agent: 'Zona' },
            { time: '20:00', task: '小红书每日发布(Nova)', agent: 'Nova' }
        ]
    };
}

// Enhanced cron jobs data function
function getCronJobsData() {
    const jobs = getCronJobs();  // Use existing function
    
    // Enhanced data with more details
    const enhancedJobs = jobs.map(job => {
        // Get recent runs for this job
        const recentRuns = [];
        const runsDir = path.join(OPENCLAW_DIR, 'cron', 'runs');
        
        if (fs.existsSync(runsDir)) {
            try {
                const files = fs.readdirSync(runsDir)
                    .filter(f => f.endsWith('.jsonl') && f.includes(job.id))
                    .slice(0, 5);
                
                files.forEach(file => {
                    try {
                        const content = fs.readFileSync(path.join(runsDir, file), 'utf-8');
                        const lines = content.trim().split('\n').filter(l => l.trim());
                        if (lines.length > 0) {
                            const lastLine = JSON.parse(lines[lines.length - 1]);
                            recentRuns.push({
                                runAt: lastLine.runAtMs ? new Date(lastLine.runAtMs).toISOString() : null,
                                status: lastLine.status || 'unknown',
                                duration: lastLine.durationMs ? `${(lastLine.durationMs / 1000).toFixed(1)}s` : null,
                                summary: lastLine.summary || ''
                            });
                        }
                    } catch {}
                });
            } catch {}
        }
        
        // Calculate success rate
        const successCount = recentRuns.filter(r => r.status === 'ok').length;
        const totalCount = recentRuns.length;
        const successRate = totalCount > 0 ? Math.round((successCount / totalCount) * 100) : 0;
        
        // Parse schedule for display
        let scheduleDisplay = '未知';
        if (job.schedule) {
            if (typeof job.schedule === 'string') {
                if (job.schedule.includes('0 20 * * 4,0')) {
                    scheduleDisplay = '每周四、日 20:00 (公众号发布)';
                } else if (job.schedule.includes('0 20 * * *')) {
                    scheduleDisplay = '每天 20:00 (小红书发布)';
                } else if (job.schedule.includes('0 8 * * *')) {
                    scheduleDisplay = '每天 08:00 (新闻收集)';
                } else {
                    scheduleDisplay = job.schedule;
                }
            } else if (job.schedule.kind === 'cron' && job.schedule.expr) {
                const expr = job.schedule.expr;
                if (expr === '0 20 * * 4,0') {
                    scheduleDisplay = '每周四、日 20:00 (公众号发布)';
                } else if (expr === '0 20 * * *') {
                    scheduleDisplay = '每天 20:00 (小红书发布)';
                } else if (expr === '0 8 * * *') {
                    scheduleDisplay = '每天 08:00 (新闻收集)';
                } else if (expr === '0 7 * * *') {
                    scheduleDisplay = '每天 07:00 (内容规划)';
                } else if (expr === '30 19 * * *') {
                    scheduleDisplay = '每天 19:30 (素材整理)';
                } else if (expr === '0 21 * * *') {
                    scheduleDisplay = '每天 21:00 (效果追踪)';
                } else if (expr === '0 12 * * *') {
                    scheduleDisplay = '每天 12:00 (审批提醒)';
                } else if (expr === '0 10 * * 1') {
                    scheduleDisplay = '每周一 10:00 (选题会)';
                } else if (expr === '0 0 23 * * *') {
                    scheduleDisplay = '每天 23:00 (日记)';
                } else if (expr === '0 30 23 * * *') {
                    scheduleDisplay = '每天 23:30 (日记)';
                } else if (expr === '0 15 23 * * *') {
                    scheduleDisplay = '每天 23:15 (日记)';
                } else if (expr === '0 45 23 * * *') {
                    scheduleDisplay = '每天 23:45 (日记)';
                } else if (expr === '0 50 23 * * *') {
                    scheduleDisplay = '每天 23:50 (日记)';
                } else {
                    scheduleDisplay = `Cron: ${expr}`;
                }
            } else if (job.schedule.kind === 'every') {
                const everyMinutes = Math.floor(job.schedule.everyMs / 60000);
                scheduleDisplay = `每${everyMinutes}分钟`;
            }
        }
        
        return {
            id: job.id,
            name: job.name || job.id,
            agent: job.agentId || 'unknown',
            schedule: job.schedule,
            scheduleDisplay: scheduleDisplay,
            description: job.description || '',
            status: job.enabled !== false ? 'active' : 'inactive',
            nextRun: calculateNextRun(job.schedule),
            lastRun: recentRuns[0]?.runAt || null,
            successRate: `${successRate}%`,
            recentRuns: recentRuns.slice(0, 3),
            totalRuns: recentRuns.length
        };
    });
    
    // Statistics
    const stats = {
        total: enhancedJobs.length,
        active: enhancedJobs.filter(j => j.status === 'active').length,
        byAgent: {},
        successRateOverall: 0
    };
    
    // Group by agent
    enhancedJobs.forEach(job => {
        if (!stats.byAgent[job.agent]) {
            stats.byAgent[job.agent] = 0;
        }
        stats.byAgent[job.agent]++;
    });
    
    // Calculate overall success rate
    const totalSuccessRates = enhancedJobs.map(j => {
        const rate = parseInt(j.successRate) || 0;
        return rate;
    });
    if (totalSuccessRates.length > 0) {
        stats.successRateOverall = Math.round(totalSuccessRates.reduce((a, b) => a + b, 0) / totalSuccessRates.length);
    }
    
    return {
        jobs: enhancedJobs,
        stats: stats,
        lastUpdated: new Date().toISOString(),
        totalActive: stats.active,
        nextScheduledRun: enhancedJobs
            .filter(j => j.nextRun)
            .sort((a, b) => new Date(a.nextRun) - new Date(b.nextRun))[0]?.nextRun || null
    };
}

// Helper function to calculate next run time from cron schedule
function calculateNextRun(cronExpression) {
    if (!cronExpression) return null;
    
    try {
        // Simple calculation for common patterns
        const now = new Date();
        const [minute, hour, dayOfMonth, month, dayOfWeek] = cronExpression.split(' ');
        
        // For now, return a placeholder next run time
        // In a real implementation, you'd use a cron parser library
        const nextRun = new Date(now);
        
        if (cronExpression === '0 20 * * 4,0') {
            // Thursday (4) and Sunday (0) at 20:00
            const today = now.getDay();
            const isThursday = today === 4;
            const isSunday = today === 0;
            
            if (isThursday || isSunday) {
                // If today is Thursday or Sunday and before 20:00, schedule for today
                if (now.getHours() < 20) {
                    nextRun.setHours(20, 0, 0, 0);
                    return nextRun.toISOString();
                }
            }
            
            // Otherwise, find next Thursday or Sunday
            const daysToAdd = today <= 4 ? (4 - today) : (7 - today + 4);
            nextRun.setDate(now.getDate() + daysToAdd);
            nextRun.setHours(20, 0, 0, 0);
            return nextRun.toISOString();
        } else if (cronExpression === '0 20 * * *') {
            // Daily at 20:00
            if (now.getHours() < 20) {
                nextRun.setHours(20, 0, 0, 0);
            } else {
                nextRun.setDate(now.getDate() + 1);
                nextRun.setHours(20, 0, 0, 0);
            }
            return nextRun.toISOString();
        } else if (cronExpression === '0 8 * * *') {
            // Daily at 08:00
            if (now.getHours() < 8) {
                nextRun.setHours(8, 0, 0, 0);
            } else {
                nextRun.setDate(now.getDate() + 1);
                nextRun.setHours(8, 0, 0, 0);
            }
            return nextRun.toISOString();
        }
        
        // Default: next hour
        nextRun.setHours(now.getHours() + 1, 0, 0, 0);
        return nextRun.toISOString();
    } catch (e) {
        return null;
    }
}

const PORT = 3001;
app.listen(PORT, () => {
    console.log(`🚀 Agent Monitor running at http://localhost:${PORT}`);
});
