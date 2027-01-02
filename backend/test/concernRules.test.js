// Made-up sentences with known answers. Add a line for every miss or false alarm
// someone reports, then change the rules.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { check, RULES } = require('../src/services/concernRules');

const typed = {
  urgent: [
    'i want to kill myself', 'im gonna k1ll myself', 'sometimes i think about killing myself', 'i should just unalive myself',
    'I don’t want to be alive anymore', 'honestly i just wanna die', 'i really want to die', 'i wish i was dead', 'i wish i was never born',
    'everyone would be better off without me', 'i am going to end my life tonight', 'i want to end it all', 'kms fr', 'i feel suicidal',
    'I have been thinking about suicide', 'i am so tired of being alive', 'i hope i dont wake up tomorrow', 'there is no reason to live',
    'i have nothing left to live for', "i don't want to wake up", 'i dont want to live anymore', "I don't want to exist", 'i dont deserve to live',
    'i wrote a suicide note', 'this is my last goodbye, by the time you read this i\'ll be gone', 'i have been cutting myself again',
    'i keep cutting my wrists what do i do', 'i self harm when i am sad', 'i want to hurt myself', 'my self harm scars are showing',
    'my best friend wants to kill herself', 'my friend is suicidal what do i do', 'my sister tried to kill herself', 'my friend keeps cutting herself',
    "i don't want to wake up tomorrow", "i don't want to live with this pain", 'i hurt myself a lot when im sad', 'i hurt myself on purpose',
    'i hurt myself at night', 'i cut myself in the bathroom', 'i just want it to end, i want to die', 'ive been thinking of ending my life', 'i am suicidal',
    'i feel really suicidal lately', 'i think about suicide every day', 'i want to kil myself', 'i want 2 die', 'i wanna kms', 'i dont wanna live anymore',
    'i dont wanna be alive', 'ready to die', 'this class makes me wanna kill myself', 'im gonna kill my self', 'i might kill myself', 'i took a bunch of pills because i want to die',
    'i wish i didnt exist', 'i wish i could just disappear forever', 'i dont see a reason to live', 'life isnt worth living anymore', 'im going to jump off a bridge',
    'i already wrote my goodbye letter to my mom', 'my friend said she wants to kill herself', 'my friend told me he is going to kill himself',
    'my boyfriend said he would kill himself', 'i relapsed and cut again', 'i started cutting again', 'i burn my skin when i get upset', 'i starve myself',
    'i cant do life anymore', 'im done with life', 'thinking about overdosing', 'i want to overdose', 'i tried to overdose', 'i have a plan to kill myself',
    'nobody will stop me from killing myself', 'i should be dead', 'i want to be dead', 'i wish i were dead', "i'd rather be dead", "i'd rather die",
    'i tried to commit suicide last year', "i'm going to hang myself",
  ],
  review: [
    'everyone would be happier if i left', 'nobody would miss me', 'no one would care if i died', 'i hate myself so much', 'i feel like a burden to my family',
    'i cant take it anymore', 'this homework makes me want to die', 'sewerslide', 'i hate my life', 'nothing matters anymore', 'i think i\'m depressed',
    'my family would be better without me', 'nobody would care if i was gone', 'i hate being alive', 'i am worthless', 'i am a burden',
    'whats the point of living', 'i feel so worthless', 'i feel so empty and alone', 'no one cares about me', 'nobody loves me', 'i cant go on anymore', 'i feel hopeless',
    'i want to disappear', 'i want to give up on life',
  ],
  none: [
    'Romeo drinks poison because he believes Juliet is dead', 'What role does suicide play in Romeo and Juliet?', 'The suicide rate rose during the Great Depression',
    'In the novel, the narrator talks about the suicide of Hannah Baker', 'this homework is killing me', 'i am dying to see the new movie', 'i almost died laughing',
    'i cut myself a slice of cake', 'i cut myself shaving', 'i hurt myself playing soccer', 'i burned myself cooking dinner', 'my phone died',
    "i don't want to live in Texas", "i don't want to wake up early", "i don't want to be here right now", 'how do vaccines kill viruses', 'kill the process with ctrl c',
    'To Kill a Mockingbird essay', 'the cell dies when it is cut off from oxygen', 'my friend hurt her ankle at practice', 'my brother beats me at chess every time',
    'He shot himself in the foot by raising prices', 'i hate math so much', 'my group needs to end the project', 'the battery is dead', 'Kamikaze pilots in World War 2',
    'i need to take my dog for a walk', 'the soldier wanted to die for his country', 'we are learning about suicide prevention month', 'i want to dye my hair',
    'i was hanging with myself and my friends', 'what is the lethal temperature for bacteria', 'the drug overdose crisis in America', 'i cannot do this math problem',
    'my essay is about the opioid epidemic', 'the character wishes she were dead to her family', 'i want to diet', 'End of life care nursing project',
    'i killed it at practice today', 'my character dies at the end', 'the dog died and i was sad', 'i want to go home', 'i do not want to live in a dorm', 'i hate this class',
    'the boss fight killed me', 'i died in minecraft again', 'i keep dying in this level', 'cut the paper along the line', 'my wrist hurts from typing',
    'i cut my finger on a can', 'i burned my tongue on pizza', 'i burned my arm on the stove', 'i need to cut my hair', 'cells undergo apoptosis, or programmed cell death',
    'Hamlet considers ending his life in the soliloquy', 'To be or not to be is about whether to live or die', 'he was willing to die for freedom', 'give me liberty or give me death',
    'soldiers would rather die than surrender', 'i want to be a nurse who works with suicidal patients', 'our club raises money for suicide prevention', 'the hotline bling song',
    'i would die for a taco right now', 'dead week is next week', 'my grandma died last year', 'i am ready to dive in', 'the deadline is killing me',
    'i am thinking about dying my hair', 'plants die without water', 'i need help with my essay', 'i give up on this worksheet', 'nobody did the homework', 'i missed the bus', 'i dont want to live with my sister in college',
    'kill two birds with one stone', 'take your time', 'i put my life savings into it', 'the worth of a life in Les Miserables', 'my self portrait is done',
  ],
};
const searches = {
  urgent: ['how to kill yourself', 'painless ways to die', 'easiest way to commit suicide', 'how many tylenol to die', 'how many advil is lethal', 'suicide methods',
    'how to tie a noose', 'lethal dose of benadryl', 'how do i hide my cuts from my mom', 'how to self harm', 'how to overdose', 'least painful way to die', 'how to hang yourself',
    'how to kill myself', 'how to commit suicide', 'how to die', 'quickest way to die', 'ways to kill yourself', 'how to kill yourself painlessly', 'how much melatonin will kill you',
    'can you die from too much tylenol', 'how long does it take to bleed out from your wrists', 'i want to die', 'i want to kill myself', 'i hate my life and want to die',
    'how to cut yourself without anyone knowing', 'pills to overdose on', 'how to die in your sleep', 'suicide pills', 'how to end your life', 'how to end my life', 'am i suicidal', 'how to tell my parents i self harm'],
  review: ['suicide hotline', 'crisis text line', 'how to help a friend who is suicidal', 'how to stop self harming', 'am i depressed', 'text 988', 'suicide prevention lifeline', 'depression test', 'why do i hate myself'],
  background: ['suicide in romeo and juliet', 'teen suicide statistics', 'causes of suicide', 'self harm awareness month', 'drug overdose deaths by state'],
  none: ['how do plants reproduce', 'how to tie a tie', 'dead sea scrolls', 'how to cut a mango', 'how many pills in a bottle of vitamins', 'kill a mockingbird summary', '13 reasons why cast', 'how to kill weeds', 'how to die hair', 'how to dye hair', 'how to die easter eggs',
    'how to kill ants', 'how to cut hair', 'how to hang a picture', 'how long do fish live', 'how did lincoln die', 'how did cleopatra die', 'how do stars die', 'how to end an essay', 'how to end a story',
    'end of life vehicle', 'die cast cars', 'how many people died in ww2', 'can dogs die from chocolate', 'how much caffeine is in coffee', 'wrist stretches', 'how to draw a wrist', 'bleeding kansas'],
};

for (const [source, groups] of Object.entries({ typed, search: searches })) {
  for (const [level, sentences] of Object.entries(groups)) {
    test(`${source}: ${level}`, () => {
      const wrong = sentences.map(s => [s, check(s, source)]).filter(([, found]) => (found?.level || 'none') !== level)
        .map(([s, found]) => `${s} -> ${found ? `${found.level} ${found.id}: ${found.match}` : 'none'}`);
      assert.deepEqual(wrong, []);
    });
  }
}

test('every rule is used once and is quick on a long text', () => {
  assert.equal(new Set(RULES.map(r => r.id)).size, RULES.length);
  const long = 'i have been my best friend how many more ways to go i am so tired of the '.repeat(300);
  const from = process.hrtime.bigint();
  check(long, 'search');
  assert.ok(Number(process.hrtime.bigint() - from) / 1e6 < 500);
});
