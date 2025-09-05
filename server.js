const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const cors = require('cors');
const path = require('path');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// 管理员路由
app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// 管理员认证中间件
function authenticateAdmin(req, res, next) {
  const { username, password } = req.body;
  if (username !== gameState.adminUsername || password !== gameState.adminPassword) {
    return res.status(401).json({ error: '管理员用户名或密码错误' });
  }
  next();
}

// 管理员登录API
app.post('/admin/login', (req, res) => {
  const { username, password } = req.body;
  if (username === gameState.adminUsername && password === gameState.adminPassword) {
    res.json({ message: '登录成功' });
  } else {
    res.status(401).json({ error: '用户名或密码错误' });
  }
});

// 管理员API
app.post('/admin/clear-game', authenticateAdmin, (req, res) => {

  // 清除游戏状态
  gameState = {
    phase: 'waiting',
    round: 0,
    players: {},
    phaseTimeLeft: 0,
    currentAuction: null,
    roomPassword: 'forest2024',
    phaseTimer: null,
    adminUsername: 'admin',
    adminPassword: 'admin123',
    bots: {},
    huntingRound: 1
  };

  // 清除定时器
  if (gameState.phaseTimer) {
    clearInterval(gameState.phaseTimer);
    gameState.phaseTimer = null;
  }

  clearGameState();
  io.emit('gameCleared');
  res.json({ message: '游戏已清除' });
});

app.post('/admin/add-bots', authenticateAdmin, (req, res) => {
  const { count } = req.body;

  const botCount = Math.min(count || 5, 10 - Object.keys(gameState.players).length);
  const bots = generateBots(botCount);

  Object.assign(gameState.players, bots);
  saveGameState();

  io.emit('botsAdded', { count: botCount, bots: Object.keys(bots) });
  broadcastGameState();
  res.json({ message: `已添加 ${botCount} 个假人玩家` });
});

app.post('/admin/ready-all-ai', authenticateAdmin, (req, res) => {
  Object.values(gameState.players).forEach(player => {
    if (player.isBot) {
      player.isReady = true;
    }
  });
  saveGameState();
  broadcastGameState();
  res.json({ message: '所有AI已设置为准备状态' });
});

app.post('/admin/next-phase', authenticateAdmin, (req, res) => {

  nextPhase();
  res.json({ message: '已切换到下一阶段' });
});

app.post('/admin/set-phase', authenticateAdmin, (req, res) => {
  const { phase, timeLeft } = req.body;

  gameState.phase = phase;
  gameState.phaseTimeLeft = timeLeft || 300;

  if (gameState.phaseTimer) {
    clearInterval(gameState.phaseTimer);
    gameState.phaseTimer = null;
  }

  if (gameState.phase !== 'waiting' && gameState.phase !== 'ended') {
    startPhaseTimer();
  }

  saveGameState();
  io.emit('phaseChanged', { phase: gameState.phase, round: gameState.round, timeLeft: gameState.phaseTimeLeft });
  res.json({ message: `阶段已设置为 ${phase}` });
});

app.get('/admin/status', (req, res) => {
  const { username, password } = req.query;
  if (username !== gameState.adminUsername || password !== gameState.adminPassword) {
    return res.status(401).json({ error: '管理员用户名或密码错误' });
  }

  res.json({
    phase: gameState.phase,
    round: gameState.round,
    timeLeft: gameState.phaseTimeLeft,
    huntingRound: gameState.huntingRound,
    playerCount: Object.keys(gameState.players).length,
    players: Object.values(gameState.players).map(p => ({
      name: p.name,
      isBot: p.isBot,
      isReady: p.isReady,
      life: p.life,
      isAlive: p.isAlive,
      identity: p.identity,
      huntingCards: p.huntingCards,
      skills: p.skills
    }))
  });
});

// 游戏状态
let gameState = {
  phase: 'waiting', // waiting, free, hunting, evolution, ended
  round: 0,
  players: {},
  phaseTimeLeft: 0,
  currentAuction: null,
  roomPassword: 'forest2024', // 默认房间密码
  phaseTimer: null,
  adminUsername: 'admin', // 管理员用户名
  adminPassword: 'admin123', // 管理员密码
  bots: {}, // 假人玩家
  huntingRound: 1, // 捕食轮次（第3、4轮有两个捕食阶段）
  pendingTrades: {} // 待处理的交易
};

// 数据持久化文件路径
const GAME_STATE_FILE = path.join(__dirname, 'game_state.json');

// 保存游戏状态到文件
function saveGameState() {
  try {
    const stateToSave = { ...gameState };
    // 移除定时器引用，因为无法序列化
    delete stateToSave.phaseTimer;
    fs.writeFileSync(GAME_STATE_FILE, JSON.stringify(stateToSave, null, 2));
  } catch (error) {
    console.error('保存游戏状态失败:', error);
  }
}

// 获取用于网络传输的安全游戏状态副本
function getSanitizedGameState(playerId) {
  // 深拷贝以避免修改原始 gameState
  const state = JSON.parse(JSON.stringify(gameState));
  delete state.phaseTimer;
  delete state.adminPassword;
  delete state.roomPassword;
  delete state.pendingTrades;

  Object.keys(state.players).forEach(pId => {
    const player = state.players[pId];
    // 如果不是当前玩家，则隐藏敏感信息
    if (pId !== playerId) {
      delete player.identity;
      delete player.huntingCards;
      delete player.skills;
      delete player.receivedLife;
      // 为了游戏性，我们暂时公开血量，如果需要也可以隐藏
      // delete player.life; 
    }
  });

  return state;
}

// 广播游戏状态更新
function broadcastGameState() {
  Object.keys(gameState.players).forEach(playerId => {
    // io.sockets.sockets 是一个 Map，存储了所有连接的 socket
    const playerSocket = io.sockets.sockets.get(playerId);
    if (playerSocket) {
      playerSocket.emit('gameStateUpdate', getSanitizedGameState(playerId));
    }
  });
}

// 从文件加载游戏状态
function loadGameState() {
  try {
    if (fs.existsSync(GAME_STATE_FILE)) {
      const data = fs.readFileSync(GAME_STATE_FILE, 'utf8');
      const savedState = JSON.parse(data);
      // 恢复游戏状态，但保持定时器为null
      gameState = { ...savedState, phaseTimer: null };
      console.log('游戏状态已从文件恢复');
      return true;
    }
  } catch (error) {
    console.error('加载游戏状态失败:', error);
  }
  return false;
}

// 清除游戏状态文件
function clearGameState() {
  try {
    if (fs.existsSync(GAME_STATE_FILE)) {
      fs.unlinkSync(GAME_STATE_FILE);
    }
  } catch (error) {
    console.error('清除游戏状态文件失败:', error);
  }
}

// 启动时尝试加载游戏状态
loadGameState();

// 身份卡定义
const IDENTITIES = [
  '黑桃K', '黑桃Q', '黑桃J',
  '红桃K', '红桃Q', '红桃J',
  '梅花K', '梅花Q', '梅花J',
  'JOKER'
];

// 技能卡定义
const SKILLS = {
  round1: [
    { id: 'eagle_eye', name: '鹰眼', description: '可秘密查看任意一名玩家身份' },
    { id: 'bloodthirsty', name: '嗜血', description: '捕食获胜额外+2生命值，失败方额外-2' },
    { id: 'mutation', name: '基因突变', description: '竞拍技能时支付生命值减少3点' }
  ],
  round2: [
    { id: 'amphibious', name: '两栖', description: '同字母不同花色时无视花色克制' },
    { id: 'parasite', name: '寄生', description: '宿主获得生命值时同步获得等量' },
    { id: 'dodge', name: '闪避', description: '被捕食时可转移目标到下一顺位' },
    { id: 'extinction', name: '物种消亡', description: '指定花色所有玩家失去5点生命值' }
  ],
  round3: [
    { id: 'three_headed', name: '三头犬', description: '可同时指定最多3名玩家捕食' },
    { id: 'scapegoat', name: '替罪羊', description: '可替代其他玩家成为被捕食方' },
    { id: 'wolf_king', name: '狼王号召', description: '选择两名小狼强制跟随捕食' }
  ]
};

// 捕食规则
function canEat(attacker, defender) {
  if (attacker === 'JOKER') return true;
  if (defender === 'JOKER') return false;

  const attackerRank = attacker.slice(-1);
  const defenderRank = defender.slice(-1);
  const attackerSuit = attacker.slice(0, 2);
  const defenderSuit = defender.slice(0, 2);

  // K > Q > J > K 循环
  const rankOrder = { 'K': 3, 'Q': 2, 'J': 1 };
  const suitOrder = { '黑桃': 3, '红桃': 2, '梅花': 1 };

  if (attackerRank !== defenderRank) {
    return rankOrder[attackerRank] > rankOrder[defenderRank];
  } else {
    return suitOrder[attackerSuit] > suitOrder[defenderSuit];
  }
}

// 获取生命值变化
function getLifeChange(round) {
  const changes = {
    1: 2,
    2: 3,
    3: 4,
    4: 6
  };
  return changes[round] || 2;
}

// 初始化玩家
function initializePlayer(playerId, playerName, isBot = false) {
  return {
    id: playerId,
    name: playerName,
    playerNumber: null, // 游戏开始时分配
    identity: null, // 游戏开始时分配
    life: 20,
    huntingCards: Array.from({ length: 10 }, (_, i) => i + 1), // 1-10号捕食卡
    skills: [],
    receivedLife: 0, // 从其他玩家获得的生命值
    isAlive: true,
    hasHunted: false,
    hasBeenHunted: false,
    isBot: isBot,
    isReady: isBot // AI 默认准备好
  };
}

// 生成假人玩家
function generateBots(count) {
  const botNames = [
    'AI-阿尔法', 'AI-贝塔', 'AI-伽马', 'AI-德尔塔', 'AI-伊普西龙',
    'AI-泽塔', 'AI-埃塔', 'AI-西塔', 'AI-约塔', 'AI-卡帕'
  ];

  const bots = {};
  for (let i = 0; i < count; i++) {
    const botId = `bot_${i + 1}`;
    const botName = botNames[i] || `AI-${i + 1}`;
    bots[botId] = initializePlayer(botId, botName, true);
  }
  return bots;
}

// 假人AI行为
function botAction(botId) {
  const bot = gameState.players[botId];
  if (!bot || !bot.isAlive) return;

  // 随机交易生命值
  if (Math.random() < 0.3) {
    const otherPlayers = Object.values(gameState.players).filter(p =>
      p.id !== botId && p.isAlive && !p.isBot
    );
    if (otherPlayers.length > 0) {
      const target = otherPlayers[Math.floor(Math.random() * otherPlayers.length)];
      const amount = Math.floor(Math.random() * 3) + 1;
      if (bot.life >= amount) {
        // 执行交易
        bot.life -= amount;
        target.life += amount;
        target.receivedLife += amount;

        io.emit('lifeTraded', {
          trader: bot.name,
          target: target.name,
          amount,
          traderLife: bot.life,
          targetLife: target.life
        });
        saveGameState();
        broadcastGameState();
      }
    }
  }

  // 随机交易捕食卡
  if (Math.random() < 0.2) {
    const otherPlayers = Object.values(gameState.players).filter(p =>
      p.id !== botId && p.isAlive && !p.isBot
    );
    if (otherPlayers.length > 0 && bot.huntingCards.length > 0) {
      const target = otherPlayers[Math.floor(Math.random() * otherPlayers.length)];
      const cardNumber = bot.huntingCards[Math.floor(Math.random() * bot.huntingCards.length)];

      bot.huntingCards = bot.huntingCards.filter(card => card !== cardNumber);
      target.huntingCards.push(cardNumber);

      io.emit('cardTraded', {
        trader: bot.name,
        target: target.name,
        cardNumber,
        traderCards: bot.huntingCards,
        targetCards: target.huntingCards
      });
      saveGameState();
      broadcastGameState();
    }
  }
}

// 假人捕食行为
function botHunt(botId) {
  const bot = gameState.players[botId];
  if (!bot || !bot.isAlive || bot.hasHunted) return;

  // 随机选择目标（只选择人类玩家）
  const humanPlayers = Object.values(gameState.players).filter(p =>
    p.id !== botId && p.isAlive && !p.isBot
  );

  if (humanPlayers.length === 0) return;

  const target = humanPlayers[Math.floor(Math.random() * humanPlayers.length)];
  const huntingCard = bot.huntingCards[Math.floor(Math.random() * bot.huntingCards.length)];

  // 执行捕食逻辑（复用现有逻辑）
  bot.huntingCards = bot.huntingCards.filter(card => card !== huntingCard);
  bot.hasHunted = true;
  target.hasBeenHunted = true;

  const lifeChange = getLifeChange(gameState.round);
  const hunterWins = canEat(bot.identity, target.identity);

  if (hunterWins) {
    bot.life += lifeChange;
    target.life -= lifeChange;
  } else {
    bot.life -= lifeChange;
    target.life += lifeChange;
  }

  // 检查淘汰
  if (target.life <= 0) {
    target.isAlive = false;
    target.life = 0;
    bot.life += 3; // 淘汰奖励
    bot.huntingCards.push(...target.huntingCards); // 获得所有捕食卡
  }

  io.emit('huntResult', {
    hunter: bot.name,
    target: target.name,
    hunterWins,
    lifeChange,
    hunterLife: bot.life,
    targetLife: target.life
  });

  saveGameState();
  broadcastGameState();
}

// 开始游戏
function startGame() {
  const playerIds = Object.keys(gameState.players);
  if (playerIds.length < 2) return false; // 至少需要2个玩家

  // 分配编号和身份
  const identities = [...IDENTITIES];
  const numbers = Array.from({ length: playerIds.length }, (_, i) => i + 1);

  playerIds.forEach(playerId => {
    const player = gameState.players[playerId];

    // 分配随机编号
    const numberIndex = Math.floor(Math.random() * numbers.length);
    player.playerNumber = numbers.splice(numberIndex, 1)[0];

    // 分配随机身份
    const identityIndex = Math.floor(Math.random() * identities.length);
    player.identity = identities.splice(identityIndex, 1)[0];

    player.life = 20;
    player.isAlive = true;
    player.skills = [];
    player.receivedLife = 0;
  });

  gameState.round = 1;
  gameState.phase = 'free';
  gameState.phaseTimeLeft = 300; // 5分钟自由阶段
  gameState.huntingRound = 1; // 重置捕食轮次

  startPhaseTimer();
  saveGameState(); // 保存游戏状态

  // 启动假人AI定时器
  startBotTimer();

  io.emit('gameStarted', getSanitizedGameState(Object.keys(gameState.players)[0])); // Send to first player, others get update
  broadcastGameState();
  return true;
}

// 开始阶段计时器
function startPhaseTimer() {
  if (gameState.phaseTimer) {
    clearInterval(gameState.phaseTimer);
  }

  gameState.phaseTimer = setInterval(() => {
    gameState.phaseTimeLeft--;
    io.emit('phaseUpdate', { phase: gameState.phase, timeLeft: gameState.phaseTimeLeft });

    if (gameState.phaseTimeLeft <= 0) {
      nextPhase();
    }
  }, 1000);
}

// 假人AI定时器
let botTimer = null;
function startBotTimer() {
  if (botTimer) {
    clearInterval(botTimer);
  }

  botTimer = setInterval(() => {
    // 在自由阶段和捕食阶段让假人行动
    if (gameState.phase === 'free' || gameState.phase === 'hunting') {
      Object.keys(gameState.players).forEach(playerId => {
        const player = gameState.players[playerId];
        if (player && player.isBot && player.isAlive) {
          if (gameState.phase === 'free') {
            botAction(playerId);
          } else if (gameState.phase === 'hunting') {
            botHunt(playerId);
          }
        }
      });
    }
  }, 5000); // 每5秒执行一次
}

function stopBotTimer() {
  if (botTimer) {
    clearInterval(botTimer);
    botTimer = null;
  }
}

// 进入下一阶段
function nextPhase() {
  if (gameState.phaseTimer) {
    clearInterval(gameState.phaseTimer);
    gameState.phaseTimer = null;
  }

  switch (gameState.phase) {
    case 'free':
      gameState.phase = 'hunting';
      gameState.phaseTimeLeft = 60; // 1分钟捕食阶段
      resetHuntingFlags();
      break;
    case 'hunting':
      if (gameState.round <= 2) {
        // 前两轮只有一个捕食阶段
        gameState.phase = 'evolution';
        gameState.phaseTimeLeft = 120; // 2分钟进化阶段
        startAuction();
      } else {
        // 第3、4轮有两个捕食阶段
        if (gameState.huntingRound === 1) {
          // 第一圈捕食结束，开始第二圈
          gameState.huntingRound = 2;
          resetHuntingFlags();
          gameState.phaseTimeLeft = 60;
        } else {
          // 第二圈捕食结束，进入进化阶段
          gameState.phase = 'evolution';
          gameState.phaseTimeLeft = 120;
          gameState.huntingRound = 1; // 重置捕食轮次
          startAuction();
        }
      }
      break;
    case 'evolution':
      gameState.round++;
      if (gameState.round > 4) {
        gameState.phase = 'ended';
        endGame();
      } else {
        gameState.phase = 'free';
        gameState.phaseTimeLeft = 300;
        gameState.huntingRound = 1; // 重置捕食轮次
      }
      break;
  }

  startPhaseTimer();
  saveGameState(); // 保存游戏状态
  io.emit('phaseChanged', {
    phase: gameState.phase,
    round: gameState.round,
    timeLeft: gameState.phaseTimeLeft,
    huntingRound: gameState.huntingRound
  });
}

// 重置捕食标志
function resetHuntingFlags() {
  Object.values(gameState.players).forEach(player => {
    player.hasHunted = false;
    player.hasBeenHunted = false;
  });
}

// 开始拍卖
function startAuction() {
  const currentSkills = gameState.round <= 2 ? SKILLS.round1 :
    gameState.round <= 3 ? SKILLS.round2 : SKILLS.round3;

  if (currentSkills.length > 0) {
    const skill = currentSkills[0];
    gameState.currentAuction = {
      skill: skill,
      highestBid: 0,
      highestBidder: null,
      timeLeft: 10
    };

    const auctionTimer = setInterval(() => {
      gameState.currentAuction.timeLeft--;
      io.emit('auctionUpdate', gameState.currentAuction);

      if (gameState.currentAuction.timeLeft <= 0) {
        clearInterval(auctionTimer);
        endAuction();
      }
    }, 1000);

    io.emit('auctionStarted', gameState.currentAuction);
  }
}

// 结束拍卖
function endAuction() {
  if (gameState.currentAuction && gameState.currentAuction.highestBidder) {
    const bidder = gameState.players[gameState.currentAuction.highestBidder];
    if (bidder && bidder.life >= gameState.currentAuction.highestBid) {
      bidder.life -= gameState.currentAuction.highestBid;
      bidder.skills.push(gameState.currentAuction.skill);
      io.emit('auctionWon', {
        player: bidder.name,
        skill: gameState.currentAuction.skill,
        cost: gameState.currentAuction.highestBid
      });
      console.log(`[游戏日志] 拍卖获胜: ${bidder.name} 以 ${gameState.currentAuction.highestBid} 生命值赢得 ${gameState.currentAuction.skill.name}`);
    }
  }

  gameState.currentAuction = null;
  io.emit('auctionEnded');
}

// 结束游戏
function endGame() {
  const alivePlayers = Object.values(gameState.players).filter(p => p.isAlive);
  const winner = alivePlayers.reduce((prev, current) =>
    (prev.life > current.life) ? prev : current
  );

  io.emit('gameEnded', { winner: winner, players: gameState.players });
}

// Socket.IO 连接处理
io.on('connection', (socket) => {
  console.log('玩家连接:', socket.id);

  // 玩家加入房间
  socket.on('joinRoom', (data) => {
    const { playerName, password, isReconnect } = data;

    if (password !== gameState.roomPassword) {
      socket.emit('joinError', '密码错误');
      return;
    }

    // 检查是否重名
    const existingPlayerByName = Object.values(gameState.players).find(p => p.name === playerName);
    if (existingPlayerByName && !isReconnect) {
      socket.emit('joinError', '该昵称已被使用');
      return;
    }

    // 如果是重连，检查是否已有该玩家
    if (isReconnect) {
      const existingPlayer = Object.values(gameState.players).find(p => p.name === playerName);
      if (existingPlayer) {
        // 更新socket ID
        const oldId = existingPlayer.id;
        gameState.players[socket.id] = { ...existingPlayer, id: socket.id };
        delete gameState.players[oldId];

        saveGameState();
        socket.emit('reconnectSuccess', { playerId: socket.id, gameState: getSanitizedGameState(socket.id) });
        io.emit('playerReconnected', { playerName, playerCount: Object.keys(gameState.players).length });
        broadcastGameState();
        return;
      } else {
        // 如果找不到重连玩家，按新玩家处理
      }
    }

    if (Object.keys(gameState.players).length >= 10) {
      socket.emit('joinError', '房间已满');
      return;
    }

    if (gameState.phase !== 'waiting' && !isReconnect) {
      socket.emit('joinError', '游戏已开始');
      return;
    }

    gameState.players[socket.id] = initializePlayer(socket.id, playerName);
    saveGameState(); // 保存游戏状态
    socket.emit('joinSuccess', { playerId: socket.id, gameState: getSanitizedGameState(socket.id) });
    io.emit('playerJoined', { playerName, playerCount: Object.keys(gameState.players).length });
    broadcastGameState();
  });

  // 玩家准备
  socket.on('toggleReady', () => {
    const player = gameState.players[socket.id];
    if (player && gameState.phase === 'waiting') {
      player.isReady = !player.isReady;
      broadcastGameState();

      // 检查是否所有人都已准备
      const players = Object.values(gameState.players);
      // 至少需要2个玩家才能开始
      if (players.length >= 2 && players.every(p => p.isReady)) {
        startGame();
      }
    }
  });

  // 捕食
  socket.on('hunt', (data) => {
    const { targetId, huntingCard } = data;
    const hunter = gameState.players[socket.id];
    const target = gameState.players[targetId];

    if (!hunter || !target || !hunter.isAlive || !target.isAlive) {
      socket.emit('huntError', '无效的捕食目标');
      return;
    }

    if (hunter.hasHunted) {
      socket.emit('huntError', '本阶段已捕食过');
      return;
    }

    if (!hunter.huntingCards.includes(huntingCard)) {
      socket.emit('huntError', '没有该捕食卡');
      return;
    }

    // 消耗捕食卡
    hunter.huntingCards = hunter.huntingCards.filter(card => card !== huntingCard);
    hunter.hasHunted = true;
    target.hasBeenHunted = true;

    const lifeChange = getLifeChange(gameState.round);
    const hunterWins = canEat(hunter.identity, target.identity);

    if (hunterWins) {
      hunter.life += lifeChange;
      target.life -= lifeChange;
    } else {
      hunter.life -= lifeChange;
      target.life += lifeChange;
    }

    // 检查淘汰
    if (target.life <= 0) {
      target.isAlive = false;
      target.life = 0;
      hunter.life += 3; // 淘汰奖励
      hunter.huntingCards.push(...target.huntingCards); // 获得所有捕食卡
    }

    // 不再向客户端发送游戏日志
    // io.emit('huntResult', ...);
    // io.emit('lifeTraded', ...);
    // io.emit('cardTraded', ...);
    // io.emit('auctionWon', ...);
    // io.emit('bidPlaced', ...);

    // 在服务器端打印日志
    console.log(`[游戏日志] 捕食结果: ${hunter.name} ${hunterWins ? '成功' : '失败'} 捕食 ${target.name}`);

    saveGameState(); // 保存游戏状态
    broadcastGameState();
  });

  // 移除旧的交易逻辑
  // socket.on('tradeLife', ...);
  // socket.on('tradeCard', ...);

  // 发起交易
  socket.on('proposeTrade', (data) => {
    const { targetId, tradeType, amount, cardNumber } = data;
    const proposer = gameState.players[socket.id];
    const target = gameState.players[targetId];

    if (!proposer || !target || !proposer.isAlive || !target.isAlive) {
      socket.emit('tradeError', '无效的交易目标');
      return;
    }

    const tradeId = `${socket.id}-${targetId}-${Date.now()}`;
    const tradeDetails = {
      id: tradeId,
      proposerId: socket.id,
      proposerName: proposer.name,
      targetId: targetId,
      targetName: target.name,
      tradeType, // 'life' or 'card'
      amount,
      cardNumber,
      status: 'pending'
    };

    gameState.pendingTrades[tradeId] = tradeDetails;
    saveGameState();

    // 通知目标玩家有新的交易请求
    io.to(targetId).emit('newTradeProposal', tradeDetails);
    socket.emit('tradeProposed', tradeDetails); // 通知发起者交易已发起
  });

  // 响应交易
  socket.on('respondToTrade', (data) => {
    const { tradeId, accepted } = data;
    const trade = gameState.pendingTrades[tradeId];
    const responder = gameState.players[socket.id];

    if (!trade || trade.targetId !== socket.id || !responder) {
      socket.emit('tradeError', '无效的交易或无权响应');
      return;
    }

    if (trade.status !== 'pending') {
      socket.emit('tradeError', '交易已处理');
      return;
    }

    const proposer = gameState.players[trade.proposerId];

    if (accepted) {
      // 检查交易条件是否仍然满足
      if (trade.tradeType === 'life') {
        if (proposer.life < trade.amount) {
          io.to(proposer.id).emit('tradeError', '生命值不足，交易失败');
          io.to(responder.id).emit('tradeError', '对方生命值不足，交易失败');
          trade.status = 'failed';
        } else if (responder.receivedLife + trade.amount > 10) {
          io.to(proposer.id).emit('tradeError', '对方已达到生命值接收上限，交易失败');
          io.to(responder.id).emit('tradeError', '你已达到生命值接收上限，交易失败');
          trade.status = 'failed';
        } else {
          proposer.life -= trade.amount;
          responder.life += trade.amount;
          responder.receivedLife += trade.amount;
          trade.status = 'completed';

          console.log(`[游戏日志] 交易完成: ${proposer.name} 向 ${responder.name} 交易了 ${trade.amount} 点生命值`);
          // io.emit('lifeTraded', ...);
        }
      } else if (trade.tradeType === 'card') {
        if (!proposer.huntingCards.includes(trade.cardNumber)) {
          // ...
          trade.status = 'failed';
        } else {
          proposer.huntingCards = proposer.huntingCards.filter(card => card !== trade.cardNumber);
          responder.huntingCards.push(trade.cardNumber);
          trade.status = 'completed';
          console.log(`[游戏日志] 交易完成: ${proposer.name} 向 ${responder.name} 交易了 ${trade.cardNumber} 号捕食卡`);
          // io.emit('cardTraded', ...);
        }
      }
    } else {
      trade.status = 'rejected';
    }

    // 通知双方交易结果
    io.to(proposer.id).emit('tradeResult', trade);
    io.to(responder.id).emit('tradeResult', trade);

    // 从待处理列表中移除
    delete gameState.pendingTrades[tradeId];
    saveGameState();
    broadcastGameState();
  });

  // 竞拍技能
  socket.on('bidSkill', (bidAmount) => {
    if (!gameState.currentAuction) {
      socket.emit('bidError', '当前没有进行中的拍卖');
      return;
    }

    const player = gameState.players[socket.id];
    if (!player || !player.isAlive) {
      socket.emit('bidError', '无效的玩家');
      return;
    }

    if (player.life < bidAmount) {
      socket.emit('bidError', '生命值不足');
      return;
    }

    if (bidAmount <= gameState.currentAuction.highestBid) {
      socket.emit('bidError', '出价必须高于当前最高价');
      return;
    }

    gameState.currentAuction.highestBid = bidAmount;
    gameState.currentAuction.highestBidder = socket.id;

    saveGameState(); // 保存游戏状态
    io.emit('auctionUpdate', gameState.currentAuction); // 仅更新拍卖状态
    console.log(`[游戏日志] 出价: ${player.name} 出价 ${bidAmount}`);
  });

  // 玩家断开连接
  socket.on('disconnect', () => {
    console.log('玩家断开连接:', socket.id);
    if (gameState.players[socket.id]) {
      delete gameState.players[socket.id];
      saveGameState(); // 保存游戏状态
      io.emit('playerLeft', { playerCount: Object.keys(gameState.players).length });
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`森林进化论服务器运行在端口 ${PORT}`);
  console.log(`访问 http://localhost:${PORT} 开始游戏`);
});
