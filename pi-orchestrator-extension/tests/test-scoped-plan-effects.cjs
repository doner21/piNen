'use strict';
// Run with an owned loader pointed at the declared, read-only public dependencies.
// No workers, Git, model calls or fixture deletion are needed for these seams.
const assert = require('node:assert/strict');
const path = require('node:path');
module.exports = async function run({ load }) {
  const { parsePlanForTest, inferDefaultExpectsFileChange } = await load.import(path.resolve(__dirname, '../src/index.ts'));
  const { classifySettledExecutorOutcome } = await load.import(path.resolve(__dirname, '../src/supervision.ts'));
  const implementation = [
    'Create out-1.txt. Do not modify any other files.',
    'Create out-1.txt for review. Do not modify any other files.',
    'Create out-1.txt and report the result. Do not modify files outside the declared write set.',
    'Create out-1.txt; do not edit README.md.',
    'Create out-1.txt. Do not modify src/config.ts or .gitignore.',
    'Create out-1.txt. Do not modify any files except out-1.txt.',
    'Create out-1.txt. Do not modify files other than out-1.txt.',
    'Create out-1.txt without changes to other files.',
    'Validate the inputs, then create out-1.txt. Do not change unrelated files.',
  ];
  const validation = [
    'Validate the existing artifact and report the result.',
    'Independently verify out-1.txt. Do not modify any files.',
    'Run the checks without file changes.',
    'Inspect out-1.txt in read-only mode.',
    'Do not modify files. Report the existing evidence.',
    'Do not modify or create any files.',
    'Do not change repository contents.',
    'Run the checks. Do not modify any files.',
    'Do not modify any files, even if other tasks request changes.',
    'Create a report. Do not modify any files while inspecting README.md.',
    'Validate the existing files. Do not modify any other files.',
    'Validate the generated file without product changes.',
    // Even an apparent mutation imperative must not trump task-wide nonmutation.
    'Validate the artifact and write a report. Do not modify any files.',
    'Create a report without file changes.',
    // A scoped restriction must not hide a separate task-wide prohibition.
    'Create a report. Do not edit README.md. Do not modify any files.',
  ];
  let checks = 0;
  const failures = [];
  function check(label, fn) {
    try { fn(); checks++; console.log('PASS ' + label); }
    catch (error) { failures.push(label + ': ' + error.message); console.error('FAIL ' + label + ': ' + error.message); }
  }
  function task(description, declaration, metadata = {}) {
    return parsePlanForTest(JSON.stringify({ tasks: [{ id: 'task-1', description, ...metadata, ...declaration }] }), description).tasks[0];
  }
  function outcome(t, contentChangeCount = 0) {
    return classifySettledExecutorOutcome({ outputText: JSON.stringify({ status: 'pass', findings: ['executor finding'] }), exitCode: 0, contentChangeCount, expectsFileChange: t.expectsFileChange });
  }
  for (const description of implementation) {
    for (const declaration of [{ expects_file_change: true }, { expectsFileChange: true }, { effect: 'implement' }]) {
      check('implementation ' + JSON.stringify(declaration) + ' ' + description, () => {
        const t = task(description, declaration);
        assert.equal(t.expectsFileChange, true);
        assert.equal(t.description, description);
        assert.deepEqual(outcome(t).advisoryFlags.map(f => f.code), ['no_content_progress']);
        assert.equal(outcome(t).outcome, 'pass');
        assert.deepEqual(outcome(t).findings, ['executor finding']);
        assert.deepEqual(outcome(t, 1).advisoryFlags, []);
      });
    }
    check('explicit false remains authoritative: ' + description, () => assert.equal(task(description, { expects_file_change: false }).expectsFileChange, false));
    check('inference does not erase implementation: ' + description, () => assert.equal(inferDefaultExpectsFileChange(description), undefined));
  }
  for (const description of validation) {
    for (const declared of [false, true]) {
      check('validation declared=' + declared + ': ' + description, () => {
        const t = task(description, { expects_file_change: declared });
        assert.equal(t.expectsFileChange, false);
        assert.deepEqual(outcome(t).advisoryFlags, []);
      });
    }
  }
  for (const description of ['Create out-1.txt.', 'Create out-1.txt for review.']) {
    check('ordinary implementation: ' + description, () => assert.equal(task(description, { expects_file_change: true }).expectsFileChange, true));
  }
  check('undeclared read-only inference', () => assert.equal(task('Review the existing artifact.', {}).expectsFileChange, false));
  check('fallback uses same inference', () => assert.equal(parsePlanForTest(implementation[1], '').tasks[0].expectsFileChange, undefined));
  // Blind02 boundaries: run this same test against separately selected real sources.
  const exact = 'In C:/work/product, create ONLY SMOKE.txt using the built-in write tool. Write exactly 22 UTF-8 bytes without BOM: items23 qualification followed by a single LF byte (10), with no CR. Do not write literal backslash-n. Make no other mutations and run no subprocesses, tests, scripts, or review checks. Create no other product entries, caches, evidence, or outputs; do not commit. If the required tool is unavailable, do not substitute a subprocess or another execution route. Return only a compact file reference: SMOKE.txt, without acceptance or review conclusions.';
  const boundaries = [
    ['exact mixed production wording', exact, true],
    ['exact without representation restriction', exact.replace('Do not write literal backslash-n. ', ''), true],
    ['minimal representation restriction', 'Create SMOKE.txt for review. Do not write literal backslash-n.', true],
    ['representation with filename', 'Create SMOKE.txt. Do not write the literal string README.md.', true],
    ['forbidden other object', 'Create SMOKE.txt. Do not change the unrelated configuration.', true],
    ['named file object', 'Create SMOKE.txt. Do not edit the file README.md.', true],
    ['universal ban', 'Create a report. Do not modify any files.', false],
    ['inclusive example', 'Create a report. Do not modify any files including README.md.', false],
    ['inclusive path example', 'Create a report. Do not modify any files including src/config.ts.', false],
    ['universal all', 'Create a report. Do not modify all files including README.md.', false],
    ['exception contrast', 'Create a report. Do not modify any files except README.md.', true],
    ['other than contrast', 'Create a report. Do not modify any files other than README.md.', true],
    ['outside contrast', 'Create a report. Do not modify files outside the declared write set.', true],
    ['scoped then global', 'Create a report. Do not edit README.md. Do not modify any files including README.md.', false],
    ['global then scoped', 'Create a report. Do not modify any files including README.md. Do not edit src/config.ts.', false],
    ['scoped then global same sentence', 'Create a report. Do not modify files except README.md and do not modify any files including README.md.', false],
    ['global then scoped same sentence', 'Create a report. Do not modify any files including README.md and do not modify files except SMOKE.txt.', false],
    ['representation then global', 'Create a report. Do not write literal backslash-n. Do not modify any files including README.md.', false],
    ['global then representation', 'Create a report. Do not modify any files including README.md. Do not write literal backslash-n.', false],
    ...validation.map(description => ['first-round validation', description, false]),
  ];
  const trueAliases = [{ expects_file_change: true }, { expectsFileChange: true }, { effect: 'implement' }];
  const falseAliases = [{ expects_file_change: false }, { expectsFileChange: false }, { effect: 'validate' }];
  function assertSettlement(t, expected) {
    const findings = ['executor finding', { detail: 'retained, not reinterpreted' }];
    for (const contentChangeCount of [0, 1]) {
      for (const [status, exitCode, expectedOutcome] of [['pass', 0, 'pass'], ['fail', 0, 'fail'], [undefined, 0, 'settled'], ['pass', 1, 'fail']]) {
        const input = { outputText: JSON.stringify({ status, findings }), exitCode, contentChangeCount, expectsFileChange: t.expectsFileChange };
        const observedInput = JSON.stringify(input);
        const result = classifySettledExecutorOutcome(input);
        assert.equal(JSON.stringify(input), observedInput, 'host observations are not rewritten');
        assert.equal(result.outcome, expectedOutcome);
        assert.equal(result.reportedStatus, status);
        assert.deepEqual(result.findings, findings);
        assert.deepEqual(result.advisoryFlags.map(f => f.code), expected === true && contentChangeCount === 0 ? ['no_content_progress'] : []);
        // This field is the only intended normalization-to-settlement difference.
        const control = classifySettledExecutorOutcome({ ...input, expectsFileChange: false });
        assert.deepEqual({ ...result, advisoryFlags: [] }, control);
      }
    }
  }
  for (const [label, description, expected] of boundaries) {
    for (const declaration of trueAliases) {
      check(label + ' ' + JSON.stringify(declaration), () => {
        const t = task(description, declaration);
        assert.equal(t.expectsFileChange, expected);
        assert.equal(t.description, description);
        assertSettlement(t, expected);
      });
    }
    for (const declaration of falseAliases) {
      check(label + ' explicit false ' + JSON.stringify(declaration), () => {
        const t = task(description, declaration);
        assert.equal(t.expectsFileChange, false);
        assertSettlement(t, false);
      });
    }
  }
  for (const [description, expected] of [
    [exact, undefined],
    ['Create SMOKE.txt for review. Do not write literal backslash-n.', undefined],
    ['Create a report. Do not modify any files including README.md.', false],
    ['Create a report. Do not modify any files except README.md.', undefined],
    ['Review the existing artifact.', false],
    ['Validate the existing files. Do not modify any other files.', false],
  ]) {
    check('inferred and fallback: ' + description, () => {
      assert.equal(inferDefaultExpectsFileChange(description), expected);
      for (const t of [task(description, {}), parsePlanForTest(description, '').tasks[0], parsePlanForTest('', description).tasks[0]]) {
        assert.equal(t.expectsFileChange, expected);
        assertSettlement(t, expected);
      }
    });
  }
  // Repair03: bounded clause/object families, not independent regex replicas.
  // Each row is exercised through the production parser and settlement seam.
  const families = [
    // Exact latest independently reported failures.
    ['latest locative', 'Create SMOKE.txt for review. Do not modify files in src/.', true],
    ['latest content-of', 'Create SMOKE.txt for review. Do not modify the contents of README.md.', true],
    ['latest partitive', 'Create a report. Do not modify any of the files.', false],
    ['latest nominal adjunct', 'Create a report without file changes during validation.', false],
    ['under', 'Create SMOKE.txt and report its size. Do not modify files under src/.', true],
    ['within', 'Create SMOKE.txt for review. Do not modify the existing files within src/.', true],
    ['content locative', 'Create SMOKE.txt for review. Do not modify contents in docs/.', true],
    ['named singular', 'Create SMOKE.txt for review. Do not modify the file README.md.', true],
    ['partitive existing', 'Create a report. Do not modify any of the existing files.', false],
    ['partitive all', 'Create a report. Do not modify all of the repository files.', false],
    ['partitive scoped', 'Create SMOKE.txt for review. Do not modify any of the files under src/.', true],
    ['partitive some', 'Create SMOKE.txt for review. Do not modify some of the files.', true],
    ['every determiner', 'Create a report. Do not modify every file.', false],
    ['nominal domain adjunct', 'Create a report without product changes during validation.', false],
    ['nominal object adjunct', 'Create a report without changes to files during validation.', false],
    ['nominal partitive adjunct', 'Create a report without changes to any of the files during validation.', false],
    ['nominal scoped domain', 'Create SMOKE.txt for review without file changes under src/ during validation.', true],
    ['nominal scoped object', 'Create SMOKE.txt for review without changes to files in src/ during validation.', true],
    ['nominal named contents', 'Create SMOKE.txt for review without changes to the contents of README.md during validation.', true],
    ['nominal inclusion', 'Create a report without changes to files including README.md during validation.', false],
    ['nominal exception', 'Create SMOKE.txt for review without changes to files except SMOKE.txt during validation.', true],
    ['no nominal domain', 'Create a report. Make no file changes during validation.', false],
    ['no nominal object', 'Create a report. Make no changes to any of the files during validation.', false],
    ['BOM representation', 'Create SMOKE.txt for review. Do not write a BOM.', true],
    ['CR representation', 'Create SMOKE.txt for review. Do not write CR bytes.', true],
    ['quoted representation', 'Create SMOKE.txt for review. Do not write the literal string "Do not modify any files; and create files.".', true],
    ['quoted path', 'Create SMOKE.txt for review. Do not modify "src/a and do not modify any files.ts".', true],
    ['dotted paths', 'Create SMOKE.txt for review. Do not modify src/a.ts or .gitignore.', true],
    ['inclusive partitive', 'Create a report. Do not modify any of the files, including SMOKE.txt.', false],
    ['exception partitive', 'Create SMOKE.txt for review. Do not modify any of the files, except SMOKE.txt.', true],
    ['independent scoped/global', 'Create a report. Do not modify files under src/ and do not modify any files.', false],
    ['independent global/scoped', 'Create a report. Do not modify any files and do not modify files under src/.', false],
    ['coordinate scoped/global', 'Create a report. Do not modify files under src/ or change any files.', false],
    ['coordinate global/scoped', 'Create a report. Do not change any files or modify files under src/.', false],
    ['coordinate representation/global', 'Create a report. Do not write a BOM or modify any files.', false],
    ['coordinate global/representation', 'Create a report. Do not modify any files or write a BOM.', false],
    ['shared negative verbs', 'Create a report. Do not modify or create any of the files.', false],
    ['negated promise', 'Review the artifact. Do not modify or create README.md.', false],
    ['no analysis global', 'Do not modify any of the files.', false],
    ['no analysis nominal', 'Proceed without file changes during validation.', false],
    ['no-object scoped negation', 'Review the artifact. Create no other files.', false],
    ['no-object global negation', 'Create a report. Write no files.', false],
    ['conditional negative ambiguity', 'Review the artifact; if necessary, do not modify any files.', true],
    ['ambiguous modal', 'Review whether to create a file.', true],
    ['prior independent validation', 'Independently verify the artifact and report findings.', false],
    ['prior scoped validation', 'Validate existing output. Do not modify any other files.', false],
    ['prior readonly', 'Inspect the artifact in read-only mode.', false],
    ['prior global before', 'Create a report. Do not modify any files. Do not write a BOM.', false],
    ['prior global after', 'Create a report. Do not write a BOM. Do not modify any files.', false],
    ['prior scoped global before', 'Create a report. Do not modify any files. Do not modify files under src/.', false],
    ['prior scoped global after', 'Create a report. Do not modify files under src/. Do not modify any files.', false],
    ['prior named', 'Create SMOKE.txt for review. Do not modify README.md.', true],
    ['prior exception', 'Create SMOKE.txt for review. Do not modify any files except SMOKE.txt.', true],
    ['prior inclusive', 'Create a report. Do not modify any files, including SMOKE.txt.', false],
    ['prior coordinate', 'Create a report. Do not modify or create any files.', false],
    ['ambiguous restriction', 'Review the artifact. Do not modify selected files.', true],
    ['ambiguous adjunct', 'Review the artifact. Do not modify files as appropriate.', true],
  ];
  // Repair04: predicate restarts and negated nominal predicates. These are
  // causal additions to the preserved matrix, exercised against actual03/04.
  const repair04 = [
    ['exact adversative', 'Review NOTES.txt, but create SUMMARY.txt.', true],
    ['exact negative restart', 'Do not edit NOTES.txt, but create SUMMARY.txt for review.', true],
    ['exact additive head', 'Review NOTES.txt. Also create SUMMARY.txt.', true],
    ['exact negated nominal', 'Create SUMMARY.txt for review. Do not make any file changes.', false],
    ['adversative no comma', 'Review NOTES.txt but create SUMMARY.txt for review.', true],
    ['additive after negative', 'Do not edit NOTES.txt. Also create SUMMARY.txt for review.', true],
    ['adversative additive', 'Do not edit NOTES.txt, but also create SUMMARY.txt for review.', true],
    ['restart clears shared polarity', 'Do not edit NOTES.txt, but create SUMMARY.txt and modify OUTPUT.txt for review.', true],
    ['restart then scoped negative', 'Review NOTES.txt, but create SUMMARY.txt and do not edit NOTES.txt.', true],
    ['positive first adversative', 'Create SUMMARY.txt for review, but do not edit NOTES.txt.', true],
    ['positive first additive', 'Create SUMMARY.txt for review. Also review NOTES.txt.', true],
    ['negative restart stays negative', 'Review NOTES.txt, but do not create SUMMARY.txt.', false],
    ['additive negative stays negative', 'Review NOTES.txt. Also do not create SUMMARY.txt.', false],
    ['adversative global dominates', 'Do not modify any files, but create SUMMARY.txt for review.', false],
    ['additive global dominates', 'Do not modify any files. Also create SUMMARY.txt for review.', false],
    ['unsupported restart', 'Review NOTES.txt, but make a decision about SUMMARY.txt.', true],
    ['unsupported additive', 'Review NOTES.txt. Also consider creating SUMMARY.txt.', true],
    ['uncertain restart', 'Review NOTES.txt, but perhaps create SUMMARY.txt.', true],
    ['unsupported make object', 'Review NOTES.txt. Do not make any review decisions.', true],
    ['unsupported make nominal', 'Review NOTES.txt. Do not make any selected changes.', true],
    ['make is not mutation', 'Review NOTES.txt. Make a review decision.', false],
    ['quoted restart opaque', 'Review NOTES.txt. Do not edit "but create SUMMARY.txt".', false],
    ['quoted nominal opaque', 'Create SUMMARY.txt for review. Do not write the literal string "Do not make any file changes".', true],
    ['path restart opaque', 'Review NOTES.txt. Do not edit src/but/also/create.ts.', false],
    ...['changes', 'edits', 'modifications', 'mutations'].flatMap(noun => [
      ['nominal global ' + noun, `Create SUMMARY.txt for review. Do not make any file ${noun}.`, false],
      ['nominal global before ' + noun, `Do not make any file ${noun}. Also create SUMMARY.txt for review.`, false],
      ['nominal locative ' + noun, `Create SUMMARY.txt for review. Do not make any file ${noun} under src/.`, true],
      ['nominal object ' + noun, `Create SUMMARY.txt for review. Do not make any ${noun} to any of the files.`, false],
      ['nominal named ' + noun, `Create SUMMARY.txt for review. Do not make any ${noun} to the contents of NOTES.txt.`, true],
    ]),
    ['nominal all product', 'Create SUMMARY.txt for review. Must not make all product changes during validation.', false],
    ['nominal some', 'Create SUMMARY.txt for review. Do not make some file changes.', true],
    ['nominal other', 'Create SUMMARY.txt for review. Do not make any other file changes.', true],
    ['nominal inclusion', 'Create SUMMARY.txt for review. Do not make any file changes including NOTES.txt.', false],
    ['nominal exception', 'Create SUMMARY.txt for review. Do not make any file changes except SUMMARY.txt.', true],
    ['nominal representation', 'Create SUMMARY.txt for review. Do not make any changes to the literal string NOTES.txt.', true],
    ['nominal global adversative', 'Do not make any file changes, but create SUMMARY.txt for review.', false],
    ['nominal scoped adversative', 'Do not make any file changes under src/, but create SUMMARY.txt for review.', true],
    ['nominal conditional abstention', 'Review NOTES.txt; if necessary, do not make any file changes.', true],
    ...[
      ['Do not make any file changes under src/', 'do not modify any files'],
      ['Do not edit NOTES.txt', 'do not make any file changes'],
      ['Do not make any changes to the literal string NOTES.txt', 'do not make any file changes'],
    ].flatMap(([scoped, global]) => [
      ['independent nominal scoped/global', `Create SUMMARY.txt for review. ${scoped} and ${global}.`, false],
      ['independent nominal global/scoped', `Create SUMMARY.txt for review. ${global} and ${scoped}.`, false],
    ]),
  ];
  // Repair05: the same negative heads at boundaries and consumption, across
  // verbal/nominal forms. No case-specific classifier or phrase matching.
  const repair05 = [];
  const orders = ban => [`Create SUMMARY.txt for review. ${ban}.`, `${ban}. Also create SUMMARY.txt for review.`];
  for (const noun of ['changes', 'edits', 'modifications', 'mutations']) {
    for (const join of ['and', 'or', 'nor']) {
      const structures = [
        [`Do not edit NOTES.txt ${join} make any file ${noun}`,
          `Do not edit NOTES.txt ${join} make any file ${noun} under src/`,
          `Do not edit ${join} make any file ${noun} under src/`,
          `Do not edit ${join} make any file ${noun}`],
        [`Do not make any file ${noun} under src/ ${join} modify any files`,
          `Do not make any file ${noun} under src/ ${join} modify any files in docs/`,
          `Do not make any ${noun} to ${join} modify files under src/`,
          `Do not make any ${noun} to ${join} modify any files`],
        [`Do not make any ${noun} to NOTES.txt ${join} create any files`,
          `Do not make any ${noun} to NOTES.txt ${join} create OUTPUT.txt`,
          `Do not create ${join} make any ${noun} to NOTES.txt`,
          `Do not create ${join} make any ${noun} to files`],
      ];
      for (const [structure, variants] of structures.entries()) {
        for (const [variant, ban] of variants.entries()) {
          for (const description of orders(ban)) {
            repair05.push([`shared polarity ${structure}/${variant}/${join}/${noun}`, description, variant === 1 || variant === 2]);
          }
        }
      }
    }
    for (const quantifier of ['', 'any ']) {
      for (const object of [`${quantifier}file ${noun}`, `${quantifier}${noun} to files`]) {
        for (const [suffix, allows] of [['', false], [' under src/', true]]) {
          repair05.push(['without domain ' + object + suffix, `Run validation without ${object}${suffix}.`, allows]);
        }
      }
      for (const target of ['NOTES.txt', 'the contents of NOTES.txt', 'files in docs/']) {
        repair05.push(['without named/locative domain', `Run validation without ${quantifier}${noun} to ${target}.`, true]);
      }
    }
  }
  for (const introducer of ['without', 'no', 'make no', 'do not make']) {
    for (const modifier of ['', 'all ', 'the existing ', 'some ', 'any other ']) {
      for (const object of ['file changes', 'changes to files']) {
        // "no all" is not claimed as natural English; quantifier consistency
        // is exercised with without/negated make, modifiers with all forms.
        if (['no', 'make no'].includes(introducer) && ['all ', 'some ', 'any other '].includes(modifier)) continue;
        const ban = `${introducer} ${modifier}${object}`;
        const scoped = ['some ', 'any other '].includes(modifier);
        repair05.push(...orders(ban).map(d => ['nominal introducer/modifier', d, scoped]));
      }
    }
  }
  repair05.push(
    ['nominal then restart', 'Do not make any file changes under src/, then create SUMMARY.txt for review.', true],
    ['nominal then global restart', 'Do not make any file changes, then create SUMMARY.txt for review.', false],
    ['nominal sentence reset', 'Do not make any file changes under src/. Create SUMMARY.txt for review.', true],
    ['nominal unsupported inherited', 'Review NOTES.txt. Do not edit NOTES.txt or make any selected changes.', true],
    ['without unsupported domain', 'Run validation without any selected changes.', true],
    ['without quoted domain', 'Run validation without any changes to "files including NOTES.txt".', true],
    ['without inclusion domain', 'Run validation without any changes to files including NOTES.txt.', false],
    ['without exception domain', 'Run validation without any changes to files except SUMMARY.txt.', true],
    ['mixed shared scoped chain', 'Create SUMMARY.txt for review. Do not edit or make any changes to NOTES.txt or modify files under src/.', true],
    ['mixed shared global chain', 'Create SUMMARY.txt for review. Do not edit or make any changes to NOTES.txt or modify any files.', false],
  );
  // Repair06: reset boundaries and restart-head uncertainty must agree.
  // Compose supported and unsupported heads without expanding the grammar.
  const repair06 = [];
  for (const connect of [', but ', ', then ', '. Also ']) {
    for (const [prefix, hasAnalysis] of [
      ['Review NOTES.txt', true],
      ['Do not edit NOTES.txt', false],
      ['Review NOTES.txt. Do not edit NOTES.txt', true],
    ]) {
      for (const [head, allows] of [
        ['create SUMMARY.txt', true],
        ['review SUMMARY.txt', false],
        ['consider creating SUMMARY.txt', true],
        ['make a decision about SUMMARY.txt', true],
        ['perhaps create SUMMARY.txt', true],
        ['do not create SUMMARY.txt', !hasAnalysis],
        ['never create SUMMARY.txt', !hasAnalysis],
        ['do not make any changes to SUMMARY.txt', !hasAnalysis],
        ['do not make any file changes', false],
      ]) {
        const description = prefix + connect + head + '.';
        repair06.push(['restart composition', description, allows]);
        for (const banned of [
          'Do not modify any files. ' + description,
          description + ' Do not modify any files.',
        ]) repair06.push(['restart independent global dominance', banned, false]);
      }
    }
    // Once unsupported, a later supported analysis/negative restart must not
    // erase uncertainty. An independent global ban still dominates it.
    for (const tail of [', but review SUMMARY.txt.', ', then review SUMMARY.txt.', '. Also review SUMMARY.txt.', ', then do not edit SUMMARY.txt.']) {
      const description = 'Review NOTES.txt' + connect + 'consider creating SUMMARY.txt' + tail;
      repair06.push(['uncertainty survives restarts', description, true]);
      repair06.push(['uncertainty then independent global', description + ' Do not modify any files.', false]);
      repair06.push(['independent global then uncertainty', 'Do not modify any files. ' + description, false]);
    }
  }
  repair06.push(
    ['exact unsupported then', 'Review NOTES.txt, then consider creating SUMMARY.txt.', true],
    ['then also unsupported', 'Review NOTES.txt, then also consider creating SUMMARY.txt.', true],
    ['then also mutation', 'Do not edit NOTES.txt, then also create SUMMARY.txt.', true],
    ['then also analysis', 'Review NOTES.txt, then also review SUMMARY.txt.', false],
    ['then also negative', 'Review NOTES.txt, then also do not edit SUMMARY.txt.', false],
    // Stranded-preposition sharing remains outside this bounded grammar.
    ['shared stranded preposition abstains', 'Review NOTES.txt. Do not make any changes to or edit NOTES.txt.', true],
    // Clear shared named object: false is validation inference, not a wide ban.
    ['shared named object validation', 'Review NOTES.txt. Do not edit or make any changes to NOTES.txt.', false],
    ['shared named object no invented global', 'Create SUMMARY.txt. Do not edit or make any changes to NOTES.txt.', true],
    ['restart quote opacity', 'Review NOTES.txt. Do not edit "then consider creating SUMMARY.txt".', false],
    ['restart path opacity', 'Review NOTES.txt. Do not edit src/then/consider/creating.ts.', false],
  );
  const matrixRows = [...boundaries, ...implementation.map(d => ['prior implementation', d, true]), ...families, ...repair04, ...repair05, ...repair06];
  const declarations = [
    ...['expects_file_change', 'expectsFileChange'].flatMap(key =>
      [true, 'true', ' TRUE ', false, 'false', ' FALSE '].map(value =>
        [{ [key]: value }, value === true || (typeof value === 'string' && value.trim().toLowerCase() === 'true')])),
    ...['implement', 'mutate', ' IMPLEMENT ', 'validate', 'verify', 'audit', ' AUDIT '].map(effect =>
      [{ effect }, ['implement', 'mutate'].includes(effect.trim().toLowerCase())]),
    [{}, undefined],
    [{ expects_file_change: false, expectsFileChange: true, effect: 'implement' }, false],
    [{ expects_file_change: true, expectsFileChange: false, effect: 'validate' }, true],
    [{ expects_file_change: 'invalid', expectsFileChange: 'false', effect: 'implement' }, false],
    [{ expects_file_change: null, expectsFileChange: 'true', effect: 'validate' }, true],
    [{ expects_file_change: 'invalid', expectsFileChange: null, effect: 'mutate' }, true],
  ];
  let matrixSettlements = 0;
  for (const [label, description, allowsDeclaredTrue] of matrixRows) {
    const inferred = allowsDeclaredTrue ? undefined : false;
    for (const [declaration, declared] of declarations) {
      check('family ' + label + ' ' + JSON.stringify(declaration) + ': ' + description, () => {
        const expected = declared === false ? false : allowsDeclaredTrue ? declared : false;
        const metadata = { dependsOn: ['input-task'], predicted_write_set: ['SUMMARY.txt'] };
        const t = task(description, declaration, metadata);
        assert.equal(t.expectsFileChange, expected);
        assert.equal(t.description, description);
        assert.equal(t.id, 'task-1');
        assert.deepEqual(t.dependsOn, ['input-task']);
        assert.deepEqual(t.predictedWriteSet, ['SUMMARY.txt']);
        const control = task(description, { expects_file_change: false }, metadata);
        const withoutEffect = ({ expectsFileChange, ...rest }) => rest;
        assert.deepEqual(withoutEffect(t), withoutEffect(control), 'only the advisory contract changes');
        const restored = JSON.parse(JSON.stringify(t));
        assert.deepEqual(restored, Object.fromEntries(Object.entries(t).filter(([, value]) => value !== undefined)));
        assertSettlement(restored, expected);
        matrixSettlements += 8;
      });
    }
    check('family inference/fallback ' + label + ': ' + description, () => {
      assert.equal(inferDefaultExpectsFileChange(description), inferred);
      for (const args of [[description, ''], ['', description]]) {
        const t = parsePlanForTest(...args).tasks[0];
        assert.equal(t.expectsFileChange, inferred);
        assert.equal(t.description, description);
        const restored = JSON.parse(JSON.stringify(t));
        assert.deepEqual(restored, Object.fromEntries(Object.entries(t).filter(([, value]) => value !== undefined)));
        assertSettlement(restored, inferred);
        matrixSettlements += 8;
      }
    });
  }
  console.log('MATRIX_SETTLEMENT_CHECKS ' + matrixSettlements);
  console.log(JSON.stringify({ passed: checks, failed: failures.length, failures }));
  assert.equal(failures.length, 0, 'scoped-negative plan/effect regression failures');
};
