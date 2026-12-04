import 'monaco-editor/editor/contrib/suggest/browser/suggestController';
import { ModuleKind, ModuleResolutionKind, ScriptTarget, typescriptDefaults } from 'monaco-editor/languages/features/typescript/register';

typescriptDefaults.setCompilerOptions({
  allowNonTsExtensions: true, target: ScriptTarget.ESNext, module: ModuleKind.ESNext,
  moduleResolution: ModuleResolutionKind.NodeJs, strict: true,
});
typescriptDefaults.setEagerModelSync(true);
