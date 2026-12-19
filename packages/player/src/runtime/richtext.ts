import { paintStyledText } from '../../../stage/src/rich-text';
import { painter } from './art';

// Text with mixed styles, paragraph settings or right-to-left writing.
painter.rich = paintStyledText;
