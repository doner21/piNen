'use strict';
// Root under observation. No helper-problem tests or provider calls.
require('../test-round10-fixture-cleanup.cjs').runCases().catch(error=>{
 console.error('FIXTURE_LIFECYCLE_ERROR '+error.stack);
 process.exitCode=1;
});
