import { app, Menu, MenuItemConstructorOptions, shell } from 'electron';

/**
 * Installs a standard macOS application menu so clipboard shortcuts (Cmd+C/V/X/Z/A),
 * About, Hide, Window controls, and Help links work reliably, while excluding
 * Developer Tools from Mac App Store / packaged production builds.
 */
export function installMacApplicationMenu(options: { supportUrl?: string } = {}): void {
  if (process.platform !== 'darwin') return;

  const isDev = !app.isPackaged && !process.mas;
  const supportUrl = options.supportUrl || 'https://studio.lines2code.com/support.html';

  const viewSubmenu: MenuItemConstructorOptions[] = [
    ...(isDev
      ? ([
          { role: 'reload' },
          { role: 'forceReload' },
          { role: 'toggleDevTools' },
          { type: 'separator' },
        ] as MenuItemConstructorOptions[])
      : []),
    { role: 'resetZoom' },
    { role: 'zoomIn' },
    { role: 'zoomOut' },
    { type: 'separator' },
    { role: 'togglefullscreen' },
  ];

  const template: MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'pasteAndMatchStyle' },
        { role: 'delete' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: viewSubmenu,
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        { type: 'separator' },
        { role: 'front' },
      ],
    },
    {
      role: 'help',
      submenu: [
        {
          label: 'Circle Studio Support',
          click: () => {
            void shell.openExternal(supportUrl);
          },
        },
        {
          label: 'Privacy Policy',
          click: () => {
            void shell.openExternal('https://studio.lines2code.com/privacy.html');
          },
        },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
