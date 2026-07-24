function playSound(soundName) {
	if (!sounds[soundName]) {
		console.log('could not find sound '+soundName);
		return;
	}
	if (sound) {
		var targetSound = sounds[soundName];
		targetSound._trashBattleWanted = true;
		if(targetSound._loaded)
		{
			targetSound.stop();
			targetSound.play();
		}
		else if(!targetSound._trashBattleLoadQueued)
		{
			targetSound._trashBattleLoadQueued = true;
			targetSound.once('load', function()
			{
				targetSound._trashBattleLoadQueued = false;
				if(targetSound._trashBattleWanted)
				{
					targetSound.stop();
					targetSound.play();
				}
			});
			targetSound.load();
		}
	}
}

function stopSound(soundName)
{
	if(sounds[soundName])
	{
		sounds[soundName]._trashBattleWanted = false;
		if(sounds[soundName]._loaded)
		{
			sounds[soundName].pause();
		}
	}
}
function loadSounds(soundData)
{
	for(var soundName in soundData)
	{
		var currentSound = soundData[soundName];
		var soundonload = null;
		var loop = false;
		if(currentSound.required)
		{
			soundsToBeLoaded++;
			updateLoaded();
			soundonload = newSoundLoaded;
		}
		if(currentSound.loop)
		{
			loop = currentSound.loop;
		}
		sounds[soundName] = new Howl({
		  src: [currentSound.url],
			onload: soundonload,
			loop: loop,
			preload: currentSound.required === true
		});
		sounds[soundName]._trashBattleWanted = false;
		sounds[soundName]._trashBattleLoadQueued = false;
	}
}
