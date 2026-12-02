import { expect, test } from 'claude-code/testing'

// Tests run no session.start, so no repo is detected: the fallback setting stands in.
const REPO = { options: { defaultRepo: 'acme/app' } }

const LINK = '**[#42](https://github.com/acme/app/issues/42)**'

const MESSAGES = {
  AssistantMessage: { text: 'Merged #42.', isFirstOfReply: true },
  UserMessage: { text: 'look at #42', origin: { kind: 'prompt' }, isExpanded: true },
} as const

for (const surface of ['terminal', 'desktop'] as const) {
  for (const component of ['AssistantMessage', 'UserMessage'] as const) {
    test(`${surface}: ${component} #N reaches the engine as a link`, REPO, async ($, on) => {
      const seen: string[] = []
      on('ui.render', { component: 'AssistantMessage' }, (_, e, next) => {
        seen.push(e.props.text)
        return next(e)
      })
      on('ui.render', { component: 'UserMessage' }, (_, e, next) => {
        seen.push(e.props.text)
        return next(e)
      })

      const ui = await $.ui.mount({ plugin: 'issue-links', surface, component, props: MESSAGES[component] } as never)
      expect(seen.at(-1)).toContain(LINK)
      await ui.unmount()
    })
  }
}

const QUESTION = {
  tool: 'AskUserQuestion',
  questions: [
    {
      question: 'Rebase #42 onto #17?',
      header: 'Rebase',
      multiSelect: false,
      options: [{ label: 'Yes', description: 'after #42 lands' }, { label: 'No', description: 'keep it' }],
    },
  ],
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: a question with refs gets a link row above the dialog`, REPO, async $ => {
    const ui = await $.ui.mount({ plugin: 'issue-links', surface, component: 'AskUserQuestion', props: QUESTION })
    const links = await ui.findAll({ type: 'Link' })
    expect(links.map(l => (l as { props?: { href?: string } }).props?.href ?? JSON.stringify(l))).toEqual([
      'https://github.com/acme/app/issues/42',
      'https://github.com/acme/app/issues/17',
    ])
    await ui.unmount()
  })

  test(`${surface}: a question without refs is left alone`, REPO, async $ => {
    const ui = await $.ui.mount({
      plugin: 'issue-links',
      surface,
      component: 'AskUserQuestion',
      props: { ...QUESTION, questions: [{ ...QUESTION.questions[0], question: 'Rebase?', options: [] }] },
    })
    expect(await ui.findAll({ type: 'Link' })).toHaveLength(0)
    await ui.unmount()
  })
}
