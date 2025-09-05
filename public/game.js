// 游戏客户端逻辑
class ForestGameClient {
    constructor() {
        this.socket = null;
        this.playerId = null;
        this.gameState = null;
        this.currentPhase = 'waiting';
        this.playerInfo = null; // 存储玩家信息用于重连
        this.isReconnecting = false; // 重连状态标志
        
        this.initializeElements();
        this.bindEvents();
        this.loadPlayerInfo();
        this.connectToServer();
    }
    
    initializeElements() {
        // 屏幕元素
        this.screens = {
            login: document.getElementById('loginScreen'),
            waiting: document.getElementById('waitingScreen'),
            game: document.getElementById('gameScreen'),
            end: document.getElementById('endScreen')
        };
        
        // 登录元素
        this.playerNameInput = document.getElementById('playerName');
        this.playerNumberSelect = document.getElementById('playerNumber');
        this.roomPasswordInput = document.getElementById('roomPassword');
        this.joinRoomBtn = document.getElementById('joinRoomBtn');
        this.reconnectBtn = document.getElementById('reconnectBtn');
        this.loginError = document.getElementById('loginError');
        
        // 等待界面元素
        this.playerCount = document.getElementById('playerCount');
        this.playersList = document.getElementById('playersList');
        this.startGameBtn = document.getElementById('startGameBtn');
        
        // 游戏界面元素
        this.currentPhaseSpan = document.getElementById('currentPhase');
        this.currentRoundSpan = document.getElementById('currentRound');
        this.phaseTimer = document.getElementById('phaseTimer');
        
        // 玩家信息元素
        this.myIdentity = document.getElementById('myIdentity');
        this.myLife = document.getElementById('myLife');
        this.myCards = document.getElementById('myCards');
        this.mySkills = document.getElementById('mySkills');
        
        // 其他玩家元素
        this.otherPlayers = document.getElementById('otherPlayers');
        
        // 交易元素
        this.lifeTargetPlayer = document.getElementById('lifeTargetPlayer');
        this.lifeAmount = document.getElementById('lifeAmount');
        this.tradeLifeBtn = document.getElementById('tradeLifeBtn');
        this.cardTargetPlayer = document.getElementById('cardTargetPlayer');
        this.cardNumber = document.getElementById('cardNumber');
        this.tradeCardBtn = document.getElementById('tradeCardBtn');
        
        // 捕食元素
        this.huntTargetPlayer = document.getElementById('huntTargetPlayer');
        this.huntingCard = document.getElementById('huntingCard');
        this.huntBtn = document.getElementById('huntBtn');
        
        // 拍卖元素
        this.auctionSkillName = document.getElementById('auctionSkillName');
        this.auctionSkillDesc = document.getElementById('auctionSkillDesc');
        this.currentBid = document.getElementById('currentBid');
        this.currentBidder = document.getElementById('currentBidder');
        this.auctionTimer = document.getElementById('auctionTimer');
        this.bidAmount = document.getElementById('bidAmount');
        this.bidBtn = document.getElementById('bidBtn');
        
        // 日志元素
        this.logContent = document.getElementById('logContent');
        
        // 游戏结束元素
        this.winnerInfo = document.getElementById('winnerInfo');
        this.finalRanking = document.getElementById('finalRanking');
        this.playAgainBtn = document.getElementById('playAgainBtn');
    }
    
    bindEvents() {
        // 登录事件
        this.joinRoomBtn.addEventListener('click', () => this.joinRoom());
        this.reconnectBtn.addEventListener('click', () => this.attemptReconnect());
        
        // 开始游戏事件
        this.startGameBtn.addEventListener('click', () => this.startGame());
        
        // 交易事件
        this.tradeLifeBtn.addEventListener('click', () => this.tradeLife());
        this.tradeCardBtn.addEventListener('click', () => this.tradeCard());
        
        // 捕食事件
        this.huntBtn.addEventListener('click', () => this.hunt());
        
        // 拍卖事件
        this.bidBtn.addEventListener('click', () => this.bidSkill());
        
        // 标签切换事件
        document.querySelectorAll('.tab-btn').forEach(btn => {
            btn.addEventListener('click', (e) => this.switchTab(e.target.dataset.tab));
        });
        
        // 再来一局事件
        this.playAgainBtn.addEventListener('click', () => this.playAgain());
        
        // 输入框回车事件
        this.playerNameInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') this.joinRoom();
        });
        this.roomPasswordInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') this.joinRoom();
        });
    }
    
    // 加载玩家信息
    loadPlayerInfo() {
        const savedInfo = localStorage.getItem('forestGamePlayerInfo');
        if (savedInfo) {
            this.playerInfo = JSON.parse(savedInfo);
            // 自动填充表单
            this.playerNameInput.value = this.playerInfo.name || '';
            this.playerNumberSelect.value = this.playerInfo.number || '';
            this.roomPasswordInput.value = this.playerInfo.password || 'forest2024';
            // 显示重连按钮
            this.reconnectBtn.style.display = 'inline-block';
        }
    }
    
    // 保存玩家信息
    savePlayerInfo(name, number, password) {
        this.playerInfo = { name, number, password };
        localStorage.setItem('forestGamePlayerInfo', JSON.stringify(this.playerInfo));
    }
    
    // 清除玩家信息
    clearPlayerInfo() {
        this.playerInfo = null;
        localStorage.removeItem('forestGamePlayerInfo');
    }
    
    connectToServer() {
        this.socket = io();
        
        this.socket.on('connect', () => {
            console.log('已连接到服务器');
            // 如果有保存的玩家信息，尝试重连
            if (this.playerInfo && this.playerInfo.name) {
                this.attemptReconnect();
            }
        });
        
        this.socket.on('disconnect', () => {
            console.log('与服务器断开连接');
            this.showError('与服务器断开连接，正在尝试重连...');
            // 5秒后尝试重连
            setTimeout(() => {
                if (!this.socket.connected) {
                    this.connectToServer();
                }
            }, 5000);
        });
        
        this.socket.on('joinError', (error) => {
            this.showError(error);
        });
        
        this.socket.on('tradeError', (error) => {
            this.showError(error);
        });
        
        this.socket.on('huntError', (error) => {
            this.showError(error);
        });
        
        this.socket.on('bidError', (error) => {
            this.showError(error);
        });
        
        this.socket.on('joinSuccess', (data) => {
            this.playerId = data.playerId;
            this.gameState = data.gameState;
            this.showScreen('waiting');
            this.updateWaitingScreen();
        });
        
        this.socket.on('reconnectSuccess', (data) => {
            this.playerId = data.playerId;
            this.gameState = data.gameState;
            this.showScreen('game');
            this.updateGameScreen();
            this.addLog('重连成功，游戏状态已恢复', 'system');
            // 标记为重连状态，避免重复处理playerReconnected事件
            this.isReconnecting = true;
        });
        
        this.socket.on('playerJoined', (data) => {
            this.updatePlayerCount(data.playerCount);
            this.addPlayerToList(data.playerName);
        });
        
        this.socket.on('playerLeft', (data) => {
            this.updatePlayerCount(data.playerCount);
        });
        
        this.socket.on('playerReconnected', (data) => {
            this.updatePlayerCount(data.playerCount);
            // 只有在非重连状态下才添加玩家到列表
            if (!this.isReconnecting) {
                this.addPlayerToList(data.playerName);
            }
            this.addLog(`${data.playerName} 重新连接`, 'system');
        });
        
        this.socket.on('gameStarted', (gameState) => {
            this.gameState = gameState;
            this.showScreen('game');
            this.updateGameScreen();
        });
        
        this.socket.on('phaseChanged', (data) => {
            this.currentPhase = data.phase;
            this.updatePhaseInfo(data);
        });
        
        this.socket.on('phaseUpdate', (data) => {
            this.updateTimer(data.timeLeft);
        });
        
        this.socket.on('gameStateUpdate', (gameState) => {
            this.gameState = gameState;
            this.updateGameScreen();
        });
        
        this.socket.on('huntResult', (data) => {
            this.addLog(`捕食结果：${data.hunter} ${data.hunterWins ? '成功' : '失败'} 捕食 ${data.target}，生命值变化：${data.lifeChange}`, 'hunt');
        });
        
        this.socket.on('lifeTraded', (data) => {
            this.addLog(`交易：${data.trader} 向 ${data.target} 交易了 ${data.amount} 点生命值`, 'trade');
        });
        
        this.socket.on('cardTraded', (data) => {
            this.addLog(`交易：${data.trader} 向 ${data.target} 交易了 ${data.cardNumber} 号捕食卡`, 'trade');
        });
        
        this.socket.on('auctionStarted', (auction) => {
            this.updateAuctionInfo(auction);
        });
        
        this.socket.on('auctionUpdate', (auction) => {
            this.updateAuctionInfo(auction);
        });
        
        this.socket.on('bidPlaced', (data) => {
            this.addLog(`拍卖：${data.player} 出价 ${data.amount} 生命值`, 'auction');
        });
        
        this.socket.on('auctionWon', (data) => {
            this.addLog(`拍卖：${data.player} 以 ${data.cost} 生命值获得技能 ${data.skill.name}`, 'auction');
        });
        
        this.socket.on('auctionEnded', () => {
            this.clearAuctionInfo();
        });
        
        this.socket.on('gameEnded', (data) => {
            this.showScreen('end');
            this.updateEndScreen(data);
        });
    }
    
    joinRoom() {
        const playerName = this.playerNameInput.value.trim();
        const playerNumber = this.playerNumberSelect.value;
        const password = this.roomPasswordInput.value.trim();
        
        if (!playerName) {
            this.showError('请输入玩家姓名');
            return;
        }
        
        if (!playerNumber) {
            this.showError('请选择玩家编号');
            return;
        }
        
        if (!password) {
            this.showError('请输入房间密码');
            return;
        }
        
        // 保存玩家信息
        this.savePlayerInfo(playerName, playerNumber, password);
        
        this.socket.emit('joinRoom', {
            playerName,
            playerNumber,
            password,
            isReconnect: false
        });
    }
    
    // 尝试重连
    attemptReconnect() {
        if (!this.playerInfo) return;
        
        this.socket.emit('joinRoom', {
            playerName: this.playerInfo.name,
            playerNumber: this.playerInfo.number,
            password: this.playerInfo.password,
            isReconnect: true
        });
    }
    
    startGame() {
        this.socket.emit('startGame');
    }
    
    tradeLife() {
        const targetId = this.lifeTargetPlayer.value;
        const amount = parseInt(this.lifeAmount.value);
        
        if (!targetId) {
            this.showError('请选择交易目标');
            return;
        }
        
        if (amount <= 0) {
            this.showError('交易数量必须大于0');
            return;
        }
        
        this.socket.emit('tradeLife', { targetId, amount });
    }
    
    tradeCard() {
        const targetId = this.cardTargetPlayer.value;
        const cardNumber = parseInt(this.cardNumber.value);
        
        if (!targetId) {
            this.showError('请选择交易目标');
            return;
        }
        
        if (!cardNumber) {
            this.showError('请选择捕食卡');
            return;
        }
        
        this.socket.emit('tradeCard', { targetId, cardNumber });
    }
    
    hunt() {
        const targetId = this.huntTargetPlayer.value;
        const huntingCard = parseInt(this.huntingCard.value);
        
        if (!targetId) {
            this.showError('请选择捕食目标');
            return;
        }
        
        if (!huntingCard) {
            this.showError('请选择捕食卡');
            return;
        }
        
        this.socket.emit('hunt', { targetId, huntingCard });
    }
    
    bidSkill() {
        const amount = parseInt(this.bidAmount.value);
        
        if (amount <= 0) {
            this.showError('出价必须大于0');
            return;
        }
        
        this.socket.emit('bidSkill', amount);
    }
    
    switchTab(tabName) {
        // 移除所有活动标签
        document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('active'));
        document.querySelectorAll('.tab-content').forEach(content => content.classList.remove('active'));
        
        // 激活选中的标签
        document.querySelector(`[data-tab="${tabName}"]`).classList.add('active');
        document.getElementById(`${tabName}Trading`).classList.add('active');
    }
    
    playAgain() {
        this.clearPlayerInfo();
        location.reload();
    }
    
    showScreen(screenName) {
        Object.values(this.screens).forEach(screen => screen.classList.remove('active'));
        this.screens[screenName].classList.add('active');
    }
    
    showError(message) {
        this.loginError.textContent = message;
        setTimeout(() => {
            this.loginError.textContent = '';
        }, 5000);
    }
    
    updateWaitingScreen() {
        this.updatePlayerCount(Object.keys(this.gameState.players).length);
        this.updatePlayersList();
        
        if (Object.keys(this.gameState.players).length === 10) {
            this.startGameBtn.style.display = 'block';
        }
    }
    
    updatePlayerCount(count) {
        this.playerCount.textContent = count;
    }
    
    updatePlayersList() {
        this.playersList.innerHTML = '';
        Object.values(this.gameState.players).forEach(player => {
            const playerDiv = document.createElement('div');
            playerDiv.className = 'player-item';
            playerDiv.innerHTML = `
                <div class="player-name">${player.name}</div>
                <div class="player-status">等待中</div>
            `;
            this.playersList.appendChild(playerDiv);
        });
    }
    
    addPlayerToList(playerName) {
        // 检查是否已经存在该玩家
        const existingPlayer = Array.from(this.playersList.children).find(item => 
            item.querySelector('.player-name').textContent === playerName
        );
        
        if (existingPlayer) {
            // 如果已存在，更新状态
            existingPlayer.querySelector('.player-status').textContent = '已加入';
            return;
        }
        
        const playerDiv = document.createElement('div');
        playerDiv.className = 'player-item';
        playerDiv.innerHTML = `
            <div class="player-name">${playerName}</div>
            <div class="player-status">已加入</div>
        `;
        this.playersList.appendChild(playerDiv);
    }
    
    updateGameScreen() {
        if (!this.gameState) return;
        
        const myPlayer = this.gameState.players[this.playerId];
        if (!myPlayer) return;
        
        // 更新我的信息
        this.myIdentity.textContent = myPlayer.identity;
        this.myLife.textContent = myPlayer.life;
        this.myCards.textContent = myPlayer.huntingCards.join(', ');
        this.mySkills.textContent = myPlayer.skills.length > 0 ? 
            myPlayer.skills.map(skill => skill.name).join(', ') : '无';
        
        // 更新其他玩家
        this.updateOtherPlayers();
        
        // 更新交易选项
        this.updateTradingOptions();
        
        // 更新捕食选项
        this.updateHuntingOptions();
        
        // 根据阶段显示/隐藏面板
        this.updatePanelVisibility();
    }
    
    updateOtherPlayers() {
        this.otherPlayers.innerHTML = '';
        
        Object.entries(this.gameState.players).forEach(([playerId, player]) => {
            if (playerId === this.playerId) return;
            
            const playerCard = document.createElement('div');
            playerCard.className = `player-card ${!player.isAlive ? 'eliminated' : ''}`;
            playerCard.innerHTML = `
                <div class="player-name">${player.name}</div>
                <div class="player-life">${player.life} 血</div>
                <div class="player-cards">捕食卡: ${player.huntingCards.length}张</div>
                <div class="player-skills">技能: ${player.skills.length}个</div>
            `;
            this.otherPlayers.appendChild(playerCard);
        });
    }
    
    updateTradingOptions() {
        // 清空现有选项
        this.lifeTargetPlayer.innerHTML = '<option value="">选择玩家</option>';
        this.cardTargetPlayer.innerHTML = '<option value="">选择玩家</option>';
        
        // 添加其他玩家选项
        Object.entries(this.gameState.players).forEach(([playerId, player]) => {
            if (playerId === this.playerId || !player.isAlive) return;
            
            const option1 = document.createElement('option');
            option1.value = playerId;
            option1.textContent = player.name;
            this.lifeTargetPlayer.appendChild(option1);
            
            const option2 = document.createElement('option');
            option2.value = playerId;
            option2.textContent = player.name;
            this.cardTargetPlayer.appendChild(option2);
        });
        
        // 更新捕食卡选项
        this.updateCardOptions();
    }
    
    updateHuntingOptions() {
        // 清空现有选项
        this.huntTargetPlayer.innerHTML = '<option value="">选择目标</option>';
        this.huntingCard.innerHTML = '<option value="">选择捕食卡</option>';
        
        // 添加其他玩家选项
        Object.entries(this.gameState.players).forEach(([playerId, player]) => {
            if (playerId === this.playerId || !player.isAlive) return;
            
            const option = document.createElement('option');
            option.value = playerId;
            option.textContent = player.name;
            this.huntTargetPlayer.appendChild(option);
        });
        
        // 更新捕食卡选项
        this.updateHuntingCardOptions();
    }
    
    updateCardOptions() {
        const myPlayer = this.gameState.players[this.playerId];
        if (!myPlayer) return;
        
        this.cardNumber.innerHTML = '<option value="">选择捕食卡</option>';
        myPlayer.huntingCards.forEach(cardNumber => {
            const option = document.createElement('option');
            option.value = cardNumber;
            option.textContent = `${cardNumber}号捕食卡`;
            this.cardNumber.appendChild(option);
        });
    }
    
    updateHuntingCardOptions() {
        const myPlayer = this.gameState.players[this.playerId];
        if (!myPlayer) return;
        
        this.huntingCard.innerHTML = '<option value="">选择捕食卡</option>';
        myPlayer.huntingCards.forEach(cardNumber => {
            const option = document.createElement('option');
            option.value = cardNumber;
            option.textContent = `${cardNumber}号捕食卡`;
            this.huntingCard.appendChild(option);
        });
    }
    
    updatePanelVisibility() {
        const tradingPanel = document.getElementById('tradingPanel');
        const huntingPanel = document.getElementById('huntingPanel');
        const auctionPanel = document.getElementById('auctionPanel');
        
        // 根据阶段显示/隐藏面板
        switch (this.currentPhase) {
            case 'free':
                tradingPanel.style.display = 'block';
                huntingPanel.style.display = 'none';
                auctionPanel.style.display = 'none';
                break;
            case 'hunting':
                tradingPanel.style.display = 'none';
                huntingPanel.style.display = 'block';
                auctionPanel.style.display = 'none';
                break;
            case 'evolution':
                tradingPanel.style.display = 'none';
                huntingPanel.style.display = 'none';
                auctionPanel.style.display = 'block';
                break;
            default:
                tradingPanel.style.display = 'none';
                huntingPanel.style.display = 'none';
                auctionPanel.style.display = 'none';
        }
    }
    
    updatePhaseInfo(data) {
        const phaseNames = {
            'free': '自由阶段',
            'hunting': '捕食阶段',
            'evolution': '进化阶段',
            'ended': '游戏结束'
        };
        
        this.currentPhaseSpan.textContent = phaseNames[data.phase] || data.phase;
        this.currentRoundSpan.textContent = `第${data.round}轮`;
        this.currentPhase = data.phase;
        
        this.updatePanelVisibility();
    }
    
    updateTimer(timeLeft) {
        const minutes = Math.floor(timeLeft / 60);
        const seconds = timeLeft % 60;
        this.phaseTimer.textContent = `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
    }
    
    updateAuctionInfo(auction) {
        if (!auction) {
            this.clearAuctionInfo();
            return;
        }
        
        this.auctionSkillName.textContent = auction.skill.name;
        this.auctionSkillDesc.textContent = auction.skill.description;
        this.currentBid.textContent = auction.highestBid;
        this.currentBidder.textContent = auction.highestBidder ? 
            this.gameState.players[auction.highestBidder]?.name || '未知' : '无';
        this.auctionTimer.textContent = auction.timeLeft;
        
        // 设置最低出价
        this.bidAmount.min = auction.highestBid + 1;
        this.bidAmount.value = auction.highestBid + 1;
    }
    
    clearAuctionInfo() {
        this.auctionSkillName.textContent = '暂无拍卖';
        this.auctionSkillDesc.textContent = '';
        this.currentBid.textContent = '0';
        this.currentBidder.textContent = '无';
        this.auctionTimer.textContent = '0';
    }
    
    updateEndScreen(data) {
        this.winnerInfo.textContent = `胜利者：${data.winner.name} (${data.winner.life} 生命值)`;
        
        // 创建排行榜
        this.finalRanking.innerHTML = '';
        const sortedPlayers = Object.values(data.players)
            .sort((a, b) => b.life - a.life);
        
        sortedPlayers.forEach((player, index) => {
            const rankingItem = document.createElement('div');
            rankingItem.className = 'ranking-item';
            rankingItem.innerHTML = `
                <span class="ranking-position">第${index + 1}名</span>
                <span class="ranking-name">${player.name}</span>
                <span class="ranking-life">${player.life} 生命值</span>
            `;
            this.finalRanking.appendChild(rankingItem);
        });
    }
    
    addLog(message, type = 'action') {
        const logEntry = document.createElement('div');
        logEntry.className = `log-entry log-${type}`;
        
        const time = new Date().toLocaleTimeString();
        logEntry.innerHTML = `
            <span class="log-time">[${time}]</span>
            <span class="log-action">${message}</span>
        `;
        
        this.logContent.appendChild(logEntry);
        this.logContent.scrollTop = this.logContent.scrollHeight;
        
        // 限制日志条数
        const entries = this.logContent.querySelectorAll('.log-entry');
        if (entries.length > 50) {
            entries[0].remove();
        }
    }
}

// 页面加载完成后初始化游戏客户端
document.addEventListener('DOMContentLoaded', () => {
    new ForestGameClient();
});
