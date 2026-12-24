export { Button } from "./components/Button/Button";
export type { ButtonProps, ButtonVariant } from "./components/Button/Button";

export { Input } from "./components/Input/Input";
export type { InputProps } from "./components/Input/Input";

export { Textarea } from "./components/Textarea/Textarea";
export type { TextareaProps } from "./components/Textarea/Textarea";

export { Select } from "./components/Select/Select";
export type { SelectProps } from "./components/Select/Select";

export { Combobox } from "./components/Combobox/Combobox";
export type {
  ComboboxProps,
  ComboboxOption,
} from "./components/Combobox/Combobox";

export { Checkbox } from "./components/Checkbox/Checkbox";
export type {
  CheckboxProps,
  CheckboxVariant,
} from "./components/Checkbox/Checkbox";

export { Link } from "./components/Link/Link";
export type { LinkProps } from "./components/Link/Link";

export {
  Form,
  Label,
  FormField,
  FormError,
  FormActions,
  CancelSaveActions,
  DestructiveConfirmActions,
} from "./components/Form";
export type {
  FormProps,
  LabelProps,
  FormFieldProps,
  FormErrorProps,
  FormActionsProps,
  CancelSaveActionsProps,
  DestructiveConfirmActionsProps,
} from "./components/Form";

export { Modal } from "./components/Modal/Modal";
export type { ModalProps } from "./components/Modal/Modal";

export { ErrorBoundary } from "./components/ErrorBoundary/ErrorBoundary";
export type { ErrorBoundaryProps } from "./components/ErrorBoundary/ErrorBoundary";

export { Window } from "./components/Window/Window";
export type { WindowProps } from "./components/Window/Window";

export { Tabs } from "./components/Tabs/Tabs";
export type { TabsProps, TabItem } from "./components/Tabs/Tabs";

export { CommandPalette } from "./components/CommandPalette/CommandPalette";
export type {
  CommandPaletteProps,
  CommandPaletteSection,
  CommandPaletteItem,
} from "./components/CommandPalette/CommandPalette";

export { Icon } from "./components/Icon/Icon";
export type { IconProps } from "./components/Icon/Icon";

export { ChromeIcon } from "./components/ChromeIcon/ChromeIcon";
export type { ChromeIconProps } from "./components/ChromeIcon/ChromeIcon";
export {
  setChromeIconOverride,
  clearAllChromeIconOverrides,
  getChromeIconOverride,
  subscribeChromeIconOverrides,
} from "./components/ChromeIcon/chromeIconRegistry";
export type {
  ChromeIconOverrideProps,
  ChromeIconOverrideComponent,
} from "./components/ChromeIcon/chromeIconRegistry";

export { IconButton } from "./components/IconButton/IconButton";
export type {
  IconButtonProps,
  IconButtonVariant,
} from "./components/IconButton/IconButton";

export { OverflowMenu } from "./components/OverflowMenu/OverflowMenu";
export type { OverflowMenuProps } from "./components/OverflowMenu/OverflowMenu";

export { OverflowMenuItem } from "./components/OverflowMenu/OverflowMenuItem";
export type { OverflowMenuItemProps } from "./components/OverflowMenu/OverflowMenuItem";

export { Badge } from "./components/Badge/Badge";
export type {
  BadgeProps,
  BadgeVariant,
  BadgeSize,
} from "./components/Badge/Badge";

export { SearchInput } from "./components/SearchInput/SearchInput";
export type {
  SearchInputProps,
  SearchInputSize,
} from "./components/SearchInput/SearchInput";

export { SchemaField } from "./components/SchemaField/SchemaField";
export type { SchemaFieldProps } from "./components/SchemaField/SchemaField";

export { SegmentedControl } from "./components/SegmentedControl/SegmentedControl";
export type {
  SegmentedControlProps,
  SegmentedControlOption,
} from "./components/SegmentedControl/SegmentedControl";

export { SettingsSection } from "./components/SettingsSection/SettingsSection";
export type { SettingsSectionProps } from "./components/SettingsSection/SettingsSection";

export { TagListEditor } from "./components/TagListEditor/TagListEditor";
export type { TagListEditorProps } from "./components/TagListEditor/TagListEditor";

export { UserAvatar } from "./components/UserAvatar/UserAvatar";
export type { UserAvatarProps } from "./components/UserAvatar/UserAvatar";

export { VisuallyHidden } from "./components/VisuallyHidden/VisuallyHidden";
export type { VisuallyHiddenProps } from "./components/VisuallyHidden/VisuallyHidden";

export { Meter } from "./components/Meter/Meter";
export type { MeterProps, MeterBand } from "./components/Meter/Meter";

export { EmptyState } from "./components/EmptyState/EmptyState";
export type {
  EmptyStateProps,
  EmptyStateVariant,
} from "./components/EmptyState/EmptyState";

export { RowActions } from "./components/RowActions/RowActions";
export type { RowActionsProps } from "./components/RowActions/RowActions";

export { RowButton } from "./components/RowButton/RowButton";
export type {
  RowButtonProps,
  RowButtonDensity,
} from "./components/RowButton/RowButton";

export { FilePickerButton } from "./components/FilePickerButton/FilePickerButton";
export type { FilePickerButtonProps } from "./components/FilePickerButton/FilePickerButton";

export { ImageCropper } from "./components/ImageCropper/ImageCropper";
export type {
  ImageCropperProps,
  CropAspect,
} from "./components/ImageCropper/ImageCropper";

export { THEME_PRESETS, DEFAULT_THEME_PRESET_KEY } from "./tokens/presets";
export type { ThemePreset } from "./tokens/presets";

// Exported so app-level overlays (the desktop shell's start menu, its context
// menu) trap focus with the same implementation Window and Modal use, rather
// than each growing its own copy that drifts on what counts as focusable.
export { cx } from "./lib/cx";
export { useFocusTrap } from "./lib/focusTrap";

export {
  useAnchoredPanel,
  PANEL_EDGE_MARGIN,
  ANCHORED_PANEL_ATTR,
  anchoredPanelProps,
  isInsideAnchoredPanel,
} from "./lib/useAnchoredPanel";
export type {
  AnchoredPanel,
  AnchoredPanelStyle,
  UseAnchoredPanelOptions,
} from "./lib/useAnchoredPanel";
export { useFilePicker } from "./lib/useFilePicker";
export type { UseFilePickerOptions, FilePicker } from "./lib/useFilePicker";

// The canvas half of ImageCropper, exported separately so a caller can reuse
// the encode (and its 5MB/format rules) without the modal.
export {
  cropImageToFile,
  outputTypeFor,
  CropEncodeError,
  DEFAULT_MAX_OUTPUT_BYTES,
  DEFAULT_MAX_OUTPUT_PIXELS,
} from "./lib/cropImageToFile";
export type { CropImageOptions, CropRect } from "./lib/cropImageToFile";
