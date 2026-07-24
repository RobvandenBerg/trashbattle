var game = 
(function () {
var game = {
			version: 1.0,
			author: "Rob van den Berg, Mitchell Olsthoorn",
			updated: "",
			maxPlayers: 4,
			enemies: [],
			players: [],
			items: [],
			trashcans: [],
			floorHitpoints: [],
			state: "loading",
			gameStarting: false,
			gameStarts: 0,
			guests: 0,
			chat: 0,
			packetId: 0,
			maxScore: 5,
			maxCoins: 10,
			lives: 3,
			maxWins: 5,
			itemSettings: {coin: 1, bowlingball: 1, star: 1, heart: 1, tnt: 1},
			difficulty: 'medium',
			passwordLength: 0,
			scoreState: null,
			round: 0,
			host: null,
			getready: null,
			timedifference: serverTimeDifference,
			oldmethodtimediffernce: serverTimeDifference,
			timedifferences: [],
			selectablePlayers: [],
			level: null,
			sounds: [],
			trashcans: [],
			lastState: null,
			checkNum: 0,
			won: null,
			gameEnd: null,
			animations: [],
			showingGoal: null,
			testDividedBy: 0,
			getStarting: function()
			{
				if(this.gameStarting)
				{
					return this.gameStarts;
				}
				return false;
			},
			getPlayer: function(playerid)
			{
				return this.players[playerid-1];
			},
			getPlayerByName: function(username)
			{
				for(var i in this.players)
				{
					if(this.players[i] && this.players[i].username == username)
					{
						return this.players[i];
					}
				}
				return null;
			},
			getMaxPlayers: function()
			{
				return this.maxPlayers;
			},
			getSelectablePlayers: function()
			{
				return this.selectablePlayers;
			},
			getPlayers: function()
			{
				return this.players;
			},
			getAmountOfPlayers: function()
			{
				var amount = 0;
				for(var i in this.players)
				{
					if(this.players[i])
					{
						amount++;
					}
				}
				return amount;
			},
			isParticipant: function(username)
			{
				for(var i in this.players)
				{
					if(this.players[i].username == username)
					{
						return true;
					}
				}
				return false;
			},
			getTimeDifference: function()
			{
				return this.timedifference;
			},
			calculateServerTime: function(time)
			{
				if(!time)
				{
					time = new Date().getTime();
				}
				return time + this.getTimeDifference(time);
			},
			keyDownSend: function (keyAction) {
				if(window.trashBattleLocalInputController) {
					window.trashBattleLocalInputController.keyDown(keyAction);
				}
			},
			keyUpSend: function (keyAction) {
				if(window.trashBattleLocalInputController) {
					window.trashBattleLocalInputController.keyUp(keyAction);
				}
			},
		};
     
		return game;
}());
