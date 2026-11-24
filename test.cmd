@echo off
cd /d "%~dp0app"
node --test tests/domain.test.ts tests/api.test.ts tests/deletion.test.ts tests/workflow.test.ts tests/history.test.ts tests/masters.test.ts tests/sequences.test.ts tests/template-crud.test.ts tests/template-selection.test.ts tests/original-templates.test.ts tests/adaptive-import.test.ts tests/template-fit.test.ts tests/ciri-fix.test.ts
