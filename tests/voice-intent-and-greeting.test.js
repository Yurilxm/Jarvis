import { describe, test, expect } from '@jest/globals';
import { matchIntent, stripWakeWord, stripPoliteness } from '../src/voice/intentMatcher.js';
import { buildGreeting, _resetGreetingState } from '../src/voice/greeting.js';

describe('voice intent and greeting', () => {
  test('stripWakeWord e stripPoliteness limpam prefixos e cortesias', () => {
    expect(stripWakeWord('Ei Jarvis, por favor me manda a lista do jira')).toBe('por favor me manda a lista do jira');
    expect(stripPoliteness('por favor, me manda a lista do jira')).toBe('a lista do jira');
  });

  test('matchIntent resolve intents simples, Jira e PR', () => {
    const resumo = matchIntent('Jarvis, resumo das minhas tasks');
    expect(resumo.intent).toBe('jira-resumo');
    expect(resumo.argv).toEqual(['jira', 'resumo']);

    const jiraIssue = matchIntent('mover task SDG-71');
    expect(jiraIssue.intent).toBe('jira-move');
    expect(jiraIssue.argv).toEqual(['jira', 'move', 'SDG-71']);

    const prView = matchIntent('ver pr #12');
    expect(prView.intent).toBe('pr-view');
    expect(prView.argv).toEqual(['pr', 'view', '12']);
  });

  test('buildGreeting formata com e sem nome sem quebras', () => {
    _resetGreetingState();
    const morningDate = new Date(2026, 10, 26, 9, 0, 0);
    const withName = buildGreeting({ name: 'Yuri', date: morningDate });
    expect(withName).toContain('Yuri');

    _resetGreetingState();
    const withoutName = buildGreeting({ name: null, date: morningDate });
    expect(withoutName).not.toContain('{name}');
    expect(/\s{2,}/.test(withoutName)).toBe(false);
  });
});
