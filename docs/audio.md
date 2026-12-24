# Campaign audio in v4

Open Sound on the start screen or in Menu. Music and effects have independent levels. Mute all and the levels use the browser key `empire-v4-audio`, separate from campaigns. A click or keypress unlocks audio. The sandbox has no campaign soundtrack. A hidden tab suspends playback.

## Playback

- Title plays on the start screen. Crown introduces a new campaign and leads into Peace, the default map music. Loading a campaign skips Crown.
- Plans accompanies attack preparation, mobilisation, sorties and visible military alerts. Road accompanies the player's outbound expeditions and parades. Battle plays in field battles and sieges.
- Victory and Defeat play once for a decisive report or ending. Closing the report restores the current situation.
- Paper accompanies council business and navigation, coins accompany economy and purchases, a seal marks a castle or manual save. Ports and landings use water sounds. Scouts and cavalry use hoofbeats. Columns and military alerts use a horn. Marching, steel, cannon and cheering accompany movement, combat and victory.

The eight 18-second stereo cues have fades and deliberate gaps between repeats. They share one musical palette across regions. Ten mono effects have individual cooldowns. MP3 files are fetched on demand, with at most five entries in the decoded buffer cache. Playback uses the browser clock and never advances the simulation.

## Source and release review

The 18 MP3s in `apps/web/public/audio` were encoded from [OpenAI Sound](https://help.openai.com/en/articles/20001764-generating-sound-in-chatgpt-and-codex) generations made from text descriptions for this game. No third-party tracks, game recordings, speech or external samples were supplied. The instrumental cues use 96 kb/s and the effects 64 kb/s. The original WAVs and private generation files are excluded from the release.

Keep source records privately. Before selling, check the applicable account terms and review the recordings for potential similarities. [OpenAI terms of use](https://openai.com/policies/terms-of-use/) address ownership between the parties and possible non-unique output. This is not a third-party rights clearance or a declaration of public domain.
