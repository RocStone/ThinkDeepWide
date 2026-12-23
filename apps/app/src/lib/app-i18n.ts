import type {
  AppLocale,
  ComputerUseFailureCode,
  ComputerUseScrollDirection,
} from "@bb/domain";

export type AppMessageKey =
  | "sendConnectionUnavailable"
  | "sendConnectionChanged"
  | "sendClockSyncRequired"
  | "tutorialTitle"
  | "tutorialNext"
  | "tutorialBack"
  | "tutorialSkip"
  | "tutorialFinish"
  | "tutorialStep1Title"
  | "tutorialStep1Description"
  | "tutorialStep1Heading"
  | "tutorialStep1Body"
  | "tutorialStep1Example"
  | "tutorialStep2Title"
  | "tutorialStep2Description"
  | "tutorialStep2Heading"
  | "tutorialStep2Body"
  | "tutorialStep2Example"
  | "tutorialStep3Title"
  | "tutorialStep3Description"
  | "tutorialStep3Heading"
  | "tutorialStep3Body"
  | "tutorialStep3Example"
  | "addProject"
  | "addProjectSource"
  | "addSource"
  | "automaticContext"
  | "backToFileSearch"
  | "browseFiles"
  | "browseProjectFolder"
  | "browseWorkspaceFiles"
  | "filterFiles"
  | "cancelNewFolder"
  | "cancel"
  | "closeFloatingPreview"
  | "columnsCount"
  | "columnNumber"
  | "computerUse"
  | "computerUseActionApproval"
  | "computerUseActionCancelled"
  | "computerUseActionInvalidated"
  | "computerUseActionRejected"
  | "computerUseActionVerified"
  | "computerUseAllowOnce"
  | "computerUseApp"
  | "computerUseAwaitingApproval"
  | "computerUseCancel"
  | "computerUseCancelled"
  | "computerUseCancelling"
  | "computerUseDecisionFailed"
  | "computerUseDeny"
  | "computerUseDirectionDown"
  | "computerUseDirectionLeft"
  | "computerUseDirectionRight"
  | "computerUseDirectionUp"
  | "computerUseDriverFailed"
  | "computerUseExecuting"
  | "computerUseFailed"
  | "computerUseFailureCancelled"
  | "computerUseFailureDriverFailed"
  | "computerUseFailureDriverMissing"
  | "computerUseFailureDriverSignatureInvalid"
  | "computerUseFailureDriverStartupFailed"
  | "computerUseFailureHostDisconnected"
  | "computerUseFailureHostOffline"
  | "computerUseFailurePermissionDenied"
  | "computerUseFailurePermissionRequired"
  | "computerUseFailurePermissionRevoked"
  | "computerUseFailureReason"
  | "computerUseFailureScreenLocked"
  | "computerUseFailureServerRestarted"
  | "computerUseFailureTargetDrift"
  | "computerUseFailureTargetResolutionFailed"
  | "computerUseFailureUnknownEffect"
  | "computerUseFailureUnsupportedPlatform"
  | "computerUseFailureUserIntervened"
  | "computerUseNotEnabled"
  | "computerUseSetting"
  | "computerUseSettingDescription"
  | "computerUseNoActiveRun"
  | "computerUsePageQuarter"
  | "computerUsePause"
  | "computerUsePaused"
  | "computerUsePausing"
  | "computerUsePermissionDenied"
  | "computerUsePermissionRequired"
  | "computerUsePermissionRevoked"
  | "computerUsePlanning"
  | "computerUseReady"
  | "computerUseRetry"
  | "computerUseScroll"
  | "computerUseSendingDecision"
  | "computerUseStatusLoadFailed"
  | "computerUseSucceeded"
  | "computerUseTarget"
  | "computerUseUnavailable"
  | "computerUseUnsupported"
  | "computerUseVerifying"
  | "copyCsv"
  | "copyFileContents"
  | "copyFilePath"
  | "copyHtmlSource"
  | "copyMarkdown"
  | "fileContentsCopied"
  | "fileContentsCopyFailed"
  | "csvViewMode"
  | "csvPreview"
  | "deleted"
  | "chooseProjectFolder"
  | "codexAppServer"
  | "codexCli"
  | "codexCliFallback"
  | "codexLoginDiagnostics"
  | "codexModifiedAppServer"
  | "codexOfficialAhead"
  | "codexOfficialCurrent"
  | "codexOfficialCurrentVersion"
  | "codexOfficialLagUnknown"
  | "codexOfficialLagOne"
  | "codexOfficialLagMany"
  | "codexOfficialReleaseNewer"
  | "codexOfficialUnparseable"
  | "codexOfficialUnreachable"
  | "codexPinnedEngine"
  | "codexProbeUnparseable"
  | "codexProbeUnreachable"
  | "codexRuntimeIdentityUnavailable"
  | "codexRuntimeNotPinned"
  | "couldNotLoadDirectory"
  | "couldNotAddPath"
  | "couldNotDeriveProjectName"
  | "couldNotReadFolder"
  | "couldNotCreateFolder"
  | "createFolder"
  | "createNewFolder"
  | "documentOutline"
  | "disableLineWrap"
  | "editPath"
  | "emptyFile"
  | "english"
  | "enterFolderName"
  | "enterAbsolutePath"
  | "enterAbsoluteWslPath"
  | "enterAtLeastOneProjectPath"
  | "explicitContext"
  | "floatingPreview"
  | "failedHtmlPreview"
  | "failedLoadFile"
  | "fileNotFound"
  | "filePathCopied"
  | "filePathCopyFailed"
  | "folderName"
  | "folderNamesNoSlashes"
  | "githubActionsDetails"
  | "githubActionsFailed"
  | "githubActionsLoadingDetails"
  | "githubActionsShowDetails"
  | "githubActionsUnavailable"
  | "goToParentDirectory"
  | "goToParentFolder"
  | "goToPath"
  | "historicalAttachmentsUnsupported"
  | "historicalCannotBranch"
  | "historicalEmptyPrompt"
  | "historicalInvalidThreadIdentity"
  | "historicalMissingThreadIdentity"
  | "historicalNoSelection"
  | "historicalSourceThreadReturned"
  | "htmlViewMode"
  | "invalidProjectAbsolutePath"
  | "language"
  | "languageDescription"
  | "loadingDirectory"
  | "loadingFolder"
  | "listAnd"
  | "machine"
  | "markdownViewMode"
  | "movePreview"
  | "newFolder"
  | "newFolderName"
  | "nativeWindowsPathUnsupported"
  | "noMachineOnline"
  | "nodeContext"
  | "nodeContextDetail"
  | "nodeContextFailed"
  | "nodeContextMetadata"
  | "nodeContextReadingDetail"
  | "nodeContextReadingResponse"
  | "nodeContextRequested"
  | "nodeContextResponse"
  | "nodeContextRetry"
  | "nodeContextSearching"
  | "nodeContextSupplied"
  | "openFloatingPreview"
  | "openInEditor"
  | "openInEditorShortcut"
  | "outline"
  | "projectPath"
  | "projectName"
  | "projectPathMustNotBeRoot"
  | "preview"
  | "previewUnavailableForType"
  | "raw"
  | "recentPaths"
  | "remoteProjectPaths"
  | "remotePathsDescription"
  | "remoteWorkspacePreflightFailed"
  | "resizeBottom"
  | "resizeBottomLeft"
  | "resizeBottomRight"
  | "resizeLeft"
  | "resizeRight"
  | "resizeTop"
  | "resizeTopLeft"
  | "resizeTopRight"
  | "responseAnnotationComment"
  | "responseAnnotationCountMany"
  | "responseAnnotationCountOne"
  | "responseAnnotationDelete"
  | "refreshFile"
  | "refreshingFile"
  | "rocExtensions"
  | "retry"
  | "retrying"
  | "rowsCount"
  | "selectConnectedTaskToBrowse"
  | "selectMachine"
  | "savePath"
  | "skillRegistryInstall"
  | "skillRegistryInstallAccessibleLabel"
  | "skillRegistryInstallFailed"
  | "skillRegistryInstalled"
  | "skillRegistryInstalledAccessibleLabel"
  | "skillRegistryInstalledDescription"
  | "skillRegistryInstalling"
  | "skillRegistryInstallsDescription"
  | "simplifiedChinese"
  | "showingFirst"
  | "thisDirectoryEmpty"
  | "thisFolderEmpty"
  | "taskHasNoConnectedWorkspace"
  | "thisMachine"
  | "onlyOnePathCanUpdateProject"
  | "offline"
  | "everyMachineOffline"
  | "updateProjectPath"
  | "workspace"
  | "workspaceFiles"
  | "workspaceHostDisconnected"
  | "workspacePath"
  | "wrapLines"
  | "followSystem";

type AppMessages = Record<AppMessageKey, string>;

const MESSAGES: Record<AppLocale, AppMessages> = {
  en: {
    sendConnectionUnavailable:
      "Could not prepare this message. Check your server connection and try again.",
    sendConnectionChanged:
      "The server connection changed. Confirm the selected server before sending again.",
    sendClockSyncRequired:
      "This computer and the server have different times. Check automatic time settings on both, then try again.",
    tutorialTitle: "Tutorial",
    tutorialNext: "Next",
    tutorialBack: "Back",
    tutorialSkip: "Skip tutorial",
    tutorialFinish: "Start exploring",
    tutorialStep1Title: "Start with a conversation",
    tutorialStep1Description:
      "Meet ThinkDeepWide in about a minute. You can skip this and reopen the tutorial from the bottom left at any time.",
    tutorialStep1Heading: "Describe what you want to do",
    tutorialStep1Body:
      "Click New thread at the top left and describe your task. Select a project folder first if the task needs to read or edit code.",
    tutorialStep1Example:
      "For example: Explain this project’s structure and find its entry point.",
    tutorialStep2Title: "Choose an account and model",
    tutorialStep2Description:
      "Before sending, check which model this conversation will use.",
    tutorialStep2Heading: "Connect your account, then start",
    tutorialStep2Body:
      "Click the model name below the input to choose an available model. To sign in, open Settings at the bottom left and find the Codex or Grok account section.",
    tutorialStep2Example:
      "The tutorial sends no messages. Your task starts only when you send one.",
    tutorialStep3Title: "Explore different directions with a tree",
    tutorialStep3Description:
      "A conversation tree keeps different approaches to the same task together.",
    tutorialStep3Heading: "Branch from an existing conversation",
    tutorialStep3Body:
      "Open Tree in the right panel and create a conversation tree. Branch from a node to try another approach while keeping the original discussion.",
    tutorialStep3Example:
      "Try one simple conversation first, then branch to compare two approaches.",
    addProject: "Add project",
    addProjectSource: "Add project source",
    addSource: "Add source",
    automaticContext: "Automatic",
    backToFileSearch: "Back to file search",
    browseFiles: "Browse files",
    browseProjectFolder:
      "Browse to the project folder{hostSuffix}, or edit the path directly.",
    browseWorkspaceFiles: "Browse workspace files",
    filterFiles: "Filter files",
    cancelNewFolder: "Cancel new folder",
    cancel: "Cancel",
    closeFloatingPreview: "Close floating preview",
    columnsCount: "{count} columns",
    columnNumber: "Column {number}",
    computerUse: "Computer Use",
    computerUseActionApproval:
      "Allow ThinkDeepWide to perform this Computer Use action?",
    computerUseActionCancelled: "Action cancelled",
    computerUseActionInvalidated: "Target changed; action was not performed",
    computerUseActionRejected: "Action denied",
    computerUseActionVerified: "Scroll completed",
    computerUseAllowOnce: "Allow once",
    computerUseApp: "App: {displayName} ({appId})",
    computerUseAwaitingApproval: "Waiting for your approval",
    computerUseCancel: "Cancel",
    computerUseCancelled: "Cancelled",
    computerUseCancelling: "Cancelling…",
    computerUseDecisionFailed:
      "Could not send your decision. Nothing was scrolled. Try again.",
    computerUseDeny: "Deny",
    computerUseDirectionDown: "down",
    computerUseDirectionLeft: "left",
    computerUseDirectionRight: "right",
    computerUseDirectionUp: "up",
    computerUseDriverFailed: "Computer Use driver failed",
    computerUseExecuting: "Scrolling",
    computerUseFailed: "Failed",
    computerUseFailureCancelled: "Cancelled",
    computerUseFailureDriverFailed: "Computer Use driver failed",
    computerUseFailureDriverMissing: "Computer Use driver is not installed",
    computerUseFailureDriverSignatureInvalid:
      "Computer Use driver signature is invalid",
    computerUseFailureDriverStartupFailed:
      "Computer Use driver could not start",
    computerUseFailureHostDisconnected: "Host disconnected during the action",
    computerUseFailureHostOffline: "Host is offline",
    computerUseFailurePermissionDenied: "Accessibility permission denied",
    computerUseFailurePermissionRequired: "Accessibility permission required",
    computerUseFailurePermissionRevoked: "Accessibility permission was revoked",
    computerUseFailureReason: "Reason: {reason} ({code})",
    computerUseFailureScreenLocked: "Screen is locked",
    computerUseFailureServerRestarted: "Server restarted before completion",
    computerUseFailureTargetDrift: "Target changed before the action ran",
    computerUseFailureTargetResolutionFailed: "Target could not be found",
    computerUseFailureUnknownEffect:
      "The action's final effect could not be verified",
    computerUseFailureUnsupportedPlatform: "This platform is not supported",
    computerUseFailureUserIntervened: "You intervened during the action",
    computerUseNotEnabled:
      "Computer Use is off. Enable it in Settings after installing Codex Desktop.",
    computerUseSetting: "Computer Use",
    computerUseSettingDescription:
      "Borrow Computer Use from Codex Desktop installed on this Host. Turning this on searches for that app and authorizes ThinkDeepWide to use it.",
    computerUseNoActiveRun: "No active Computer Use run",
    computerUsePageQuarter: "0.25 page",
    computerUsePause: "Pause",
    computerUsePaused: "Paused",
    computerUsePausing: "Pausing…",
    computerUsePermissionDenied: "Accessibility permission denied",
    computerUsePermissionRequired: "Accessibility permission required",
    computerUsePermissionRevoked: "Accessibility permission was revoked",
    computerUsePlanning: "Preparing action",
    computerUseReady: "Ready",
    computerUseRetry: "Retry",
    computerUseScroll: "Scroll {direction} by {pages}",
    computerUseSendingDecision: "Sending decision…",
    computerUseStatusLoadFailed: "Could not load Computer Use status.",
    computerUseSucceeded: "Completed",
    computerUseTarget: "Target: [{elementIndex}] {expectedText}",
    computerUseUnavailable: "Unavailable",
    computerUseUnsupported: "Not supported on this machine",
    computerUseVerifying: "Verifying result",
    copyCsv: "Copy CSV",
    copyFileContents: "Copy file contents",
    copyFilePath: "Copy file path",
    copyHtmlSource: "Copy HTML source",
    copyMarkdown: "Copy Markdown",
    fileContentsCopied: "File contents copied",
    fileContentsCopyFailed: "Failed to copy file contents",
    csvViewMode: "CSV view mode",
    csvPreview: "{name} CSV preview",
    deleted: "deleted",
    chooseProjectFolder: "Choose a project folder.",
    codexAppServer: "Codex App Server",
    codexCli: "Codex CLI",
    codexCliFallback: "Codex CLI fallback",
    codexLoginDiagnostics: "Login and diagnostics",
    codexModifiedAppServer: "Modified Codex App Server",
    codexOfficialAhead:
      "Official release {latest} is {lag} ahead. Review, rebuild, and pass the Compatibility Gate manually.",
    codexOfficialCurrent: "Official release check is current.",
    codexOfficialCurrentVersion: "Official release {version} is current.",
    codexOfficialLagUnknown: "an unknown number of accepted releases",
    codexOfficialLagOne: "1 accepted release",
    codexOfficialLagMany: "{count} accepted releases",
    codexOfficialReleaseNewer: "a newer official release",
    codexOfficialUnparseable: "Official release check could not be parsed.",
    codexOfficialUnreachable: "Official release check unavailable.",
    codexPinnedEngine: "Pinned modified Engine",
    codexProbeUnparseable: "Runtime version could not be parsed",
    codexProbeUnreachable: "Runtime probe unavailable",
    codexRuntimeIdentityUnavailable: "Runtime identity unavailable",
    codexRuntimeNotPinned: "Runtime is not the pinned modified Engine",
    couldNotLoadDirectory: "Couldn't load this directory.",
    couldNotAddPath: "Could not add this path.",
    couldNotDeriveProjectName:
      "Could not derive a project name from that path.",
    couldNotReadFolder: "Couldn't read this folder.",
    couldNotCreateFolder: "Couldn't create that folder.",
    createFolder: "Create folder",
    createNewFolder: "Create new folder",
    documentOutline: "Document outline",
    disableLineWrap: "Disable line wrap",
    editPath: "Edit path",
    emptyFile: "Empty file.",
    english: "English",
    enterFolderName: "Enter a folder name.",
    enterAbsolutePath:
      "Enter an absolute path{hostSuffix} to the project folder.",
    enterAbsoluteWslPath:
      "Enter an absolute WSL path{hostSuffix} to the project folder, such as /home/me/repo or /mnt/c/...",
    enterAtLeastOneProjectPath: "Enter at least one project path.",
    explicitContext: "Explicit",
    floatingPreview: "{title} floating preview",
    failedHtmlPreview: "Failed to load HTML preview.",
    failedLoadFile: "Failed to load file.",
    fileNotFound: "File not found.",
    filePathCopied: "File path copied",
    filePathCopyFailed: "Failed to copy file path",
    folderName: "Folder name",
    folderNamesNoSlashes: "Folder names can't contain slashes.",
    githubActionsDetails:
      "GitHub Actions details (untrusted repository content)",
    githubActionsFailed: "GitHub Actions failed",
    githubActionsLoadingDetails: "Loading details…",
    githubActionsShowDetails: "View untrusted details",
    githubActionsUnavailable: "Could not read GitHub Actions details",
    goToParentDirectory: "Go to parent directory",
    goToParentFolder: "Go to parent folder",
    goToPath: "Go to path",
    historicalAttachmentsUnsupported:
      "Historical branching currently accepts one text prompt; remove attachments and retry.",
    historicalCannotBranch:
      "The selected conversation Node cannot create a branch.",
    historicalEmptyPrompt:
      "Historical branching requires a non-empty text prompt.",
    historicalInvalidThreadIdentity:
      "Historical branch RPC returned an invalid Thread identity.",
    historicalMissingThreadIdentity:
      "Historical branch RPC returned no Thread identity.",
    historicalNoSelection: "No historical conversation selection is active.",
    historicalSourceThreadReturned:
      "Historical branch RPC returned its source Thread instead of an isolated branch.",
    htmlViewMode: "HTML view mode",
    invalidProjectAbsolutePath: "Project path must be an absolute path.",
    language: "Language",
    languageDescription:
      "Choose the language for product surfaces that support localization.",
    loadingDirectory: "Loading directory…",
    loadingFolder: "Loading folder…",
    listAnd: " and ",
    machine: "Machine",
    markdownViewMode: "Markdown view mode",
    movePreview: "Move preview: {title}",
    newFolder: "New folder",
    newFolderName: "New folder name",
    nativeWindowsPathUnsupported:
      "Native Windows paths are not supported. Use a POSIX path like /home/me/repo or /mnt/c/Users/me/repo.",
    noMachineOnline:
      "No machine is online. Start one to choose a project folder.",
    nodeContext: "Node context",
    nodeContextDetail: "Detail",
    nodeContextFailed: "Node memory read failed",
    nodeContextMetadata: "Metadata",
    nodeContextReadingDetail: "Reading Node detail",
    nodeContextReadingResponse: "Reading Node response",
    nodeContextRequested: "Requested",
    nodeContextResponse: "Response",
    nodeContextRetry: "Retry",
    nodeContextSearching: "Searching Node memory",
    nodeContextSupplied: "Supplied",
    openFloatingPreview: "Open floating preview",
    openInEditor: "Open in editor",
    openInEditorShortcut: "Open in editor ({shortcut})",
    outline: "Outline",
    projectPath: "Project path",
    projectName: "Project name",
    projectPathMustNotBeRoot:
      "Project path must point to a project directory, not the filesystem root.",
    preview: "Preview",
    previewUnavailableForType: "Preview is not available for {mimeType}.",
    raw: "Raw",
    recentPaths: "Recent paths",
    remoteProjectPaths: "Remote project paths",
    remotePathsDescription:
      "Enter one or more paths on {host}. Separate paths with new lines, commas, or semicolons. Paths beginning with ~/ are expanded by that machine.",
    remoteWorkspacePreflightFailed: "Remote workspace preflight failed.",
    resizeBottom: "Resize preview from bottom edge",
    resizeBottomLeft: "Resize preview from bottom left corner",
    resizeBottomRight: "Resize preview from bottom right corner",
    resizeLeft: "Resize preview from left edge",
    resizeRight: "Resize preview from right edge",
    resizeTop: "Resize preview from top edge",
    resizeTopLeft: "Resize preview from top left corner",
    resizeTopRight: "Resize preview from top right corner",
    responseAnnotationComment: "Add an optional comment",
    responseAnnotationCountMany: "{count} annotations",
    responseAnnotationCountOne: "1 annotation",
    responseAnnotationDelete: "Delete annotation",
    refreshFile: "Refresh file",
    refreshingFile: "Refreshing file",
    rocExtensions: "ThinkDeepWide extensions",
    retry: "Retry",
    retrying: "Retrying…",
    rowsCount: "{count} rows",
    selectConnectedTaskToBrowse:
      "Select a task with a connected workspace to browse files",
    selectMachine: "Select a machine",
    savePath: "Save path",
    skillRegistryInstall: "Install",
    skillRegistryInstallAccessibleLabel:
      "Install {name} to ThinkDeepWide user skills on this server",
    skillRegistryInstallFailed: "Couldn't install this skill.",
    skillRegistryInstalled: "Installed",
    skillRegistryInstalledAccessibleLabel:
      "Installed in ThinkDeepWide user skills on this server",
    skillRegistryInstalledDescription:
      "Installed in ThinkDeepWide user skills on this server.",
    skillRegistryInstalling: "Installing",
    skillRegistryInstallsDescription:
      "Installs to ThinkDeepWide user skills on this server.",
    simplifiedChinese: "Simplified Chinese",
    showingFirst: "Showing the first {limits}.",
    thisDirectoryEmpty: "This directory is empty.",
    thisFolderEmpty: "This folder is empty.",
    taskHasNoConnectedWorkspace:
      "This task does not have a connected workspace to browse.",
    thisMachine: "this machine",
    onlyOnePathCanUpdateProject: "Only one path can update a project.",
    offline: "Offline",
    everyMachineOffline:
      "Every machine is offline. Bring one online to browse its folders.",
    updateProjectPath: "Update project path",
    workspace: "Workspace",
    workspaceFiles: "Workspace files",
    workspaceHostDisconnected: "The workspace host is disconnected.",
    workspacePath: "Workspace path",
    wrapLines: "Wrap lines",
    followSystem: "Follow system",
  },
  "zh-Hans": {
    sendConnectionUnavailable: "暂时无法完成发送准备，请检查服务器连接后重试。",
    sendConnectionChanged: "服务器连接已改变，请确认当前选择的服务器后再发送。",
    sendClockSyncRequired:
      "本机与服务器的时间不同步，请检查两端的自动时间设置后重试。",
    tutorialTitle: "教程",
    tutorialNext: "下一步",
    tutorialBack: "上一步",
    tutorialSkip: "跳过教程",
    tutorialFinish: "开始体验",
    tutorialStep1Title: "从一次对话开始",
    tutorialStep1Description:
      "用约一分钟认识 ThinkDeepWide。随时可以跳过，以后从左下角「教程」重新打开。",
    tutorialStep1Heading: "写下你想完成的事",
    tutorialStep1Body:
      "点击左上角 New thread，在输入框中描述任务。如果任务需要读写代码，先选择项目工作目录。",
    tutorialStep1Example: "例如：介绍这个项目的结构，并指出程序的启动入口。",
    tutorialStep2Title: "选择账号与模型",
    tutorialStep2Description: "发送前，确认这次对话使用的模型。",
    tutorialStep2Heading: "先连接账号，再开始任务",
    tutorialStep2Body:
      "点击输入框下方的模型名称，选择可用模型。需要登录时，打开左下角设置，找到 Codex 或 Grok 的账号设置。",
    tutorialStep2Example: "教程不会替你发送消息；实际发送后才开始执行任务。",
    tutorialStep3Title: "用对话树尝试不同方向",
    tutorialStep3Description: "对话树把同一个任务的不同探索方向放在一起。",
    tutorialStep3Heading: "从已有对话分叉",
    tutorialStep3Body:
      "在右侧面板打开 Tree，创建对话树。从已有节点分叉，就能尝试另一种思路，同时保留原来的讨论。",
    tutorialStep3Example: "先完成一次简单对话，再试着分叉比较两种方案。",
    addProject: "添加项目",
    addProjectSource: "添加项目源",
    addSource: "添加源",
    automaticContext: "自动读取",
    backToFileSearch: "返回文件搜索",
    browseFiles: "浏览文件",
    browseProjectFolder: "浏览项目文件夹{hostSuffix}，或直接编辑路径。",
    browseWorkspaceFiles: "浏览工作区文件",
    filterFiles: "筛选文件",
    cancelNewFolder: "取消新建文件夹",
    cancel: "取消",
    closeFloatingPreview: "关闭浮动预览",
    columnsCount: "{count} 列",
    columnNumber: "第 {number} 列",
    computerUse: "电脑操作",
    computerUseActionApproval: "允许 ThinkDeepWide 执行这项电脑操作吗？",
    computerUseActionCancelled: "操作已取消",
    computerUseActionInvalidated: "目标已变化；没有执行操作",
    computerUseActionRejected: "操作已拒绝",
    computerUseActionVerified: "滚动已完成",
    computerUseAllowOnce: "仅允许这一次",
    computerUseApp: "应用：{displayName}（{appId}）",
    computerUseAwaitingApproval: "等待你的确认",
    computerUseCancel: "取消",
    computerUseCancelled: "已取消",
    computerUseCancelling: "正在取消…",
    computerUseDecisionFailed: "无法发送你的决定。没有发生滚动。请重试。",
    computerUseDeny: "拒绝",
    computerUseDirectionDown: "下",
    computerUseDirectionLeft: "左",
    computerUseDirectionRight: "右",
    computerUseDirectionUp: "上",
    computerUseDriverFailed: "电脑操作驱动出错",
    computerUseExecuting: "正在滚动",
    computerUseFailed: "失败",
    computerUseFailureCancelled: "已取消",
    computerUseFailureDriverFailed: "电脑操作驱动出错",
    computerUseFailureDriverMissing: "未安装电脑操作驱动",
    computerUseFailureDriverSignatureInvalid: "电脑操作驱动签名无效",
    computerUseFailureDriverStartupFailed: "电脑操作驱动无法启动",
    computerUseFailureHostDisconnected: "操作过程中主机已断开连接",
    computerUseFailureHostOffline: "主机离线",
    computerUseFailurePermissionDenied: "已拒绝辅助功能权限",
    computerUseFailurePermissionRequired: "需要辅助功能权限",
    computerUseFailurePermissionRevoked: "辅助功能权限已被撤销",
    computerUseFailureReason: "原因：{reason}（{code}）",
    computerUseFailureScreenLocked: "屏幕已锁定",
    computerUseFailureServerRestarted: "完成前服务器已重启",
    computerUseFailureTargetDrift: "操作前目标已变化",
    computerUseFailureTargetResolutionFailed: "找不到目标",
    computerUseFailureUnknownEffect: "无法验证操作最终是否生效",
    computerUseFailureUnsupportedPlatform: "此平台不支持",
    computerUseFailureUserIntervened: "你在操作过程中进行了干预",
    computerUseNotEnabled:
      "电脑操作已关闭。请先安装 Codex Desktop，然后在设置中打开。",
    computerUseSetting: "电脑操作",
    computerUseSettingDescription:
      "借用当前 Host 上已安装的 Codex Desktop 的 Computer Use。打开此开关会查找该应用，并表示你授权 ThinkDeepWide 使用它。",
    computerUseNoActiveRun: "没有正在进行的电脑操作",
    computerUsePageQuarter: "0.25 页",
    computerUsePause: "暂停",
    computerUsePaused: "已暂停",
    computerUsePausing: "正在暂停…",
    computerUsePermissionDenied: "已拒绝辅助功能权限",
    computerUsePermissionRequired: "需要辅助功能权限",
    computerUsePermissionRevoked: "辅助功能权限已被撤销",
    computerUsePlanning: "正在准备操作",
    computerUseReady: "就绪",
    computerUseRetry: "重试",
    computerUseScroll: "向{direction}滚动 {pages}",
    computerUseSendingDecision: "正在发送决定…",
    computerUseStatusLoadFailed: "无法加载电脑操作状态。",
    computerUseSucceeded: "已完成",
    computerUseTarget: "目标：[{elementIndex}] {expectedText}",
    computerUseUnavailable: "不可用",
    computerUseUnsupported: "此机器不支持",
    computerUseVerifying: "正在验证结果",
    copyCsv: "复制 CSV",
    copyFileContents: "复制文件内容",
    copyFilePath: "复制文件路径",
    copyHtmlSource: "复制 HTML 源码",
    copyMarkdown: "复制 Markdown",
    fileContentsCopied: "已复制文件内容",
    fileContentsCopyFailed: "复制文件内容失败",
    csvViewMode: "CSV 查看模式",
    csvPreview: "{name} 的 CSV 预览",
    deleted: "已删除",
    chooseProjectFolder: "请选择项目文件夹。",
    codexAppServer: "Codex App Server",
    codexCli: "Codex CLI",
    codexCliFallback: "Codex CLI 后备运行时",
    codexLoginDiagnostics: "登录与诊断",
    codexModifiedAppServer: "魔改 Codex App Server",
    codexOfficialAhead:
      "官方版本 {latest} 已领先 {lag}。需要人工审查源码、重新构建并通过兼容性 Gate。",
    codexOfficialCurrent: "官方版本检查结果为最新。",
    codexOfficialCurrentVersion: "官方版本 {version} 当前为最新。",
    codexOfficialLagUnknown: "数量未知的已接受版本",
    codexOfficialLagOne: "1 个已接受版本",
    codexOfficialLagMany: "{count} 个已接受版本",
    codexOfficialReleaseNewer: "较新的官方版本",
    codexOfficialUnparseable: "无法解析官方版本检查结果。",
    codexOfficialUnreachable: "无法完成官方版本检查。",
    codexPinnedEngine: "已固定的魔改 Engine",
    codexProbeUnparseable: "无法解析运行时版本",
    codexProbeUnreachable: "无法探测运行时",
    codexRuntimeIdentityUnavailable: "无法取得运行时身份",
    codexRuntimeNotPinned: "当前运行时不是已固定的魔改 Engine",
    couldNotLoadDirectory: "无法读取这个目录。",
    couldNotAddPath: "无法添加这个路径。",
    couldNotDeriveProjectName: "无法从该路径推导项目名称。",
    couldNotReadFolder: "无法读取这个文件夹。",
    couldNotCreateFolder: "无法创建这个文件夹。",
    createFolder: "创建文件夹",
    createNewFolder: "新建文件夹",
    documentOutline: "文档大纲",
    disableLineWrap: "关闭自动换行",
    editPath: "编辑路径",
    emptyFile: "空文件。",
    english: "英文",
    enterFolderName: "请输入文件夹名称。",
    enterAbsolutePath: "请输入指向项目文件夹的绝对路径{hostSuffix}。",
    enterAbsoluteWslPath:
      "请输入指向项目文件夹的 WSL 绝对路径{hostSuffix}，例如 /home/me/repo 或 /mnt/c/...。",
    enterAtLeastOneProjectPath: "请至少输入一个项目路径。",
    explicitContext: "显式引用",
    floatingPreview: "{title} 浮动预览",
    failedHtmlPreview: "HTML 预览加载失败。",
    failedLoadFile: "文件加载失败。",
    fileNotFound: "找不到文件。",
    filePathCopied: "已复制文件路径",
    filePathCopyFailed: "复制文件路径失败",
    folderName: "文件夹名称",
    folderNamesNoSlashes: "文件夹名称不能包含斜杠。",
    githubActionsDetails: "GitHub Actions 详情（不可信仓库内容）",
    githubActionsFailed: "GitHub Actions 失败",
    githubActionsLoadingDetails: "正在读取详情…",
    githubActionsShowDetails: "查看不可信详情",
    githubActionsUnavailable: "无法读取 GitHub Actions 详情",
    goToParentDirectory: "前往上级目录",
    goToParentFolder: "前往上级文件夹",
    goToPath: "前往路径",
    historicalAttachmentsUnsupported:
      "从历史节点创建分支目前只接受一段文本；请移除附件后重试。",
    historicalCannotBranch: "所选 Conversation Tree 节点无法创建分支。",
    historicalEmptyPrompt: "从历史节点创建分支需要非空文本。",
    historicalInvalidThreadIdentity: "历史分支 RPC 返回了无效的 Thread 标识。",
    historicalMissingThreadIdentity: "历史分支 RPC 未返回 Thread 标识。",
    historicalNoSelection: "当前没有激活的历史对话选择。",
    historicalSourceThreadReturned:
      "历史分支 RPC 返回了来源 Thread，而不是隔离的新分支。",
    htmlViewMode: "HTML 查看模式",
    invalidProjectAbsolutePath: "项目路径必须是绝对路径。",
    language: "语言",
    languageDescription: "选择支持本地化的产品界面所使用的语言。",
    loadingDirectory: "正在读取目录…",
    loadingFolder: "正在读取文件夹…",
    listAnd: "和",
    machine: "机器",
    markdownViewMode: "Markdown 查看模式",
    movePreview: "移动预览：{title}",
    newFolder: "新建文件夹",
    newFolderName: "新文件夹名称",
    nativeWindowsPathUnsupported:
      "不支持原生 Windows 路径。请使用 /home/me/repo 或 /mnt/c/Users/me/repo 这类 POSIX 路径。",
    noMachineOnline: "没有在线机器。请先启动一台机器再选择项目文件夹。",
    nodeContext: "节点上下文",
    nodeContextDetail: "详情",
    nodeContextFailed: "节点记忆读取失败",
    nodeContextMetadata: "元数据",
    nodeContextReadingDetail: "正在读取节点详情",
    nodeContextReadingResponse: "正在读取节点回复",
    nodeContextRequested: "已请求",
    nodeContextResponse: "回复",
    nodeContextRetry: "重试",
    nodeContextSearching: "正在搜索节点记忆",
    nodeContextSupplied: "已提供",
    openFloatingPreview: "打开浮动预览",
    openInEditor: "在编辑器中打开",
    openInEditorShortcut: "在编辑器中打开（{shortcut}）",
    outline: "大纲",
    projectPath: "项目路径",
    projectName: "项目名称",
    projectPathMustNotBeRoot:
      "项目路径必须指向项目目录，不能是文件系统根目录。",
    preview: "预览",
    previewUnavailableForType: "无法预览 {mimeType} 类型的文件。",
    raw: "源码",
    recentPaths: "最近使用的路径",
    remoteProjectPaths: "远端项目路径",
    remotePathsDescription:
      "请输入 {host} 上的一个或多个路径，用换行、逗号或分号分隔。以 ~/ 开头的路径由该机器展开。",
    remoteWorkspacePreflightFailed: "远端工作区预检失败。",
    resizeBottom: "从下边缘调整预览大小",
    resizeBottomLeft: "从左下角调整预览大小",
    resizeBottomRight: "从右下角调整预览大小",
    resizeLeft: "从左边缘调整预览大小",
    resizeRight: "从右边缘调整预览大小",
    resizeTop: "从上边缘调整预览大小",
    resizeTopLeft: "从左上角调整预览大小",
    resizeTopRight: "从右上角调整预览大小",
    responseAnnotationComment: "添加批注（可选）",
    responseAnnotationCountMany: "{count} 条批注",
    responseAnnotationCountOne: "1 条批注",
    responseAnnotationDelete: "删除批注",
    refreshFile: "刷新文件",
    refreshingFile: "正在刷新文件",
    rocExtensions: "ThinkDeepWide 扩展",
    retry: "重试",
    retrying: "正在重试…",
    rowsCount: "{count} 行",
    selectConnectedTaskToBrowse: "请选择已连接工作区的任务后浏览文件",
    selectMachine: "选择机器",
    savePath: "保存路径",
    skillRegistryInstall: "安装",
    skillRegistryInstallAccessibleLabel:
      "将 {name} 安装到此服务器的 ThinkDeepWide 用户技能",
    skillRegistryInstallFailed: "无法安装此技能。",
    skillRegistryInstalled: "已安装",
    skillRegistryInstalledAccessibleLabel:
      "已安装到此服务器的 ThinkDeepWide 用户技能",
    skillRegistryInstalledDescription:
      "已安装到此服务器的 ThinkDeepWide 用户技能。",
    skillRegistryInstalling: "正在安装",
    skillRegistryInstallsDescription:
      "会安装到此服务器的 ThinkDeepWide 用户技能。",
    simplifiedChinese: "简体中文",
    showingFirst: "只显示前 {limits}。",
    thisDirectoryEmpty: "这个目录为空。",
    thisFolderEmpty: "这个文件夹为空。",
    taskHasNoConnectedWorkspace: "这个任务没有可浏览的已连接工作区。",
    thisMachine: "这台机器",
    onlyOnePathCanUpdateProject: "更新项目时只能使用一个路径。",
    offline: "离线",
    everyMachineOffline: "所有机器都已离线。请先连接一台机器再浏览文件夹。",
    updateProjectPath: "更新项目路径",
    workspace: "工作区",
    workspaceFiles: "工作区文件",
    workspaceHostDisconnected: "工作区所在 Host 已断开连接。",
    workspacePath: "工作区路径",
    wrapLines: "自动换行",
    followSystem: "跟随系统",
  },
};

/**
 * Settings copy keeps its established English text as the catalog key. This
 * makes migrations from formerly hard-coded settings strings small while the
 * literal-key type and the zh-Hans record keep both locales complete.
 */
const SETTINGS_MESSAGES_ZH_HANS = {
  "Save drafts separately for each node": "每个节点独立保存草稿",
  "When off, nodes in the same tree share a draft. Both modes keep their saved drafts on this device.":
    "关闭后，同一棵树的节点共享草稿。两种模式的已有草稿分别保存在当前设备，切换不会覆盖。",
  "Add a machine": "添加机器",
  "Code expired": "配对码已过期",
  "Code expires in {time}": "配对码将在 {time} 后过期",
  Copied: "已复制",
  Copy: "复制",
  "Couldn't create a join code.": "无法创建配对码。",
  "Creating a join code…": "正在创建配对码…",
  Done: "完成",
  "Generate a new code": "生成新配对码",
  "All projects": "所有项目",
  "All threads": "所有任务",
  "Anonymous telemetry: {status}": "匿名遥测：{status}",
  Appearance: "外观",
  Archived: "归档",
  "Archived threads": "已归档任务",
  "Archived {time}": "归档于 {time}",
  "Back to app": "返回应用",
  Blue: "蓝色",
  Caffeinate: "保持唤醒",
  "Choose the language for product surfaces that support localization.":
    "选择产品界面使用的语言。",
  Community: "社区",
  Create: "创建",
  Custom: "自定义",
  Dark: "深色",
  Debug: "调试",
  Default: "默认",
  "Directory default": "目录默认打开方式",
  "Disable provider subagents": "禁用提供方子 Agent",
  "Disable Workflow tool": "禁用 Workflow 工具",
  "Disabled by default": "默认关闭",
  "Disabled by explicit opt-out": "已显式关闭",
  "Enabled by explicit opt-in": "已显式开启",
  "Early features that are off by default. Opt in to try them.":
    "这些早期功能默认关闭，可自行开启体验。",
  Experiments: "实验功能",
  Extensions: "扩展",
  "Favicon color": "浏览器图标颜色",
  "File default": "文件默认打开方式",
  "File openers": "文件打开方式",
  "File Preferences": "文件偏好",
  "Find and restore archived threads from across your projects.":
    "查找并恢复各项目中的已归档任务。",
  Files: "文件",
  General: "通用",
  Green: "绿色",
  Keyboard: "键盘",
  "Keyboard shortcuts": "键盘快捷键",
  "Click a shortcut, then press its new keys. Changes sync to every ThinkDeepWide window.":
    "点击一个快捷键，然后按下新的组合键。更改会同步到所有 ThinkDeepWide 窗口。",
  "Show keyboard hints when holding CMD / Control":
    "按住 Command / Control 时显示快捷键提示",
  "Show shortcut badges after holding Command or Control.":
    "按住 Command 或 Control 后显示快捷键标记。",
  "Search keyboard shortcuts": "搜索键盘快捷键",
  "Search shortcuts": "搜索快捷键",
  "Reset all": "全部重置",
  "Press keys": "请按组合键",
  Unassigned: "未分配",
  Desktop: "桌面端",
  Web: "网页端",
  "Default:": "默认：",
  "Defaults:": "默认：",
  "Press a non-modifier key.": "请按下一个非修饰键。",
  "Use Command, Control, or Alt with a key.":
    "请将 Command、Control 或 Alt 与其他按键组合使用。",
  "Recording shortcut for {command}. Press keys or Escape to cancel.":
    "正在录制“{command}”的快捷键。按下组合键，或按 Escape 取消。",
  "Record shortcut for {command}, current shortcut {shortcut}":
    "录制“{command}”的快捷键，当前快捷键为 {shortcut}",
  "Default shortcut for {command}": "“{command}”的默认快捷键",
  "Default shortcuts for {command}": "“{command}”的默认快捷键",
  "Also used by {commands}. Context determines which command runs.":
    "{commands} 也使用此快捷键；实际运行的命令由当前界面决定。",
  "Clear shortcut for {command}": "清除“{command}”的快捷键",
  "Reset shortcut for {command}": "重置“{command}”的快捷键",
  "No shortcuts match “{search}”.": "没有与“{search}”匹配的快捷键。",
  Light: "浅色",
  Machines: "机器",
  "Markdown formatting in prompt box": "输入框 Markdown 格式化",
  "Mock CLI Traffic": "模拟 CLI 流量",
  "Navigate to threads on creation": "创建后前往任务",
  "No local app can open directories.": "没有可打开目录的本地应用。",
  "No local app can open files.": "没有可打开文件的本地应用。",
  "No archived threads match these filters.":
    "没有符合这些筛选条件的已归档任务。",
  "No archived threads match your search.": "没有符合搜索条件的已归档任务。",
  "Open links in the in-app browser": "在应用内浏览器打开链接",
  Orange: "橙色",
  Palette: "配色",
  "Palettes change ThinkDeepWide's colors across light and dark mode. Choose a built-in palette or create one from a prompt.":
    "配色会同时改变 ThinkDeepWide 的浅色和深色外观。可以选择内置配色，也可以通过提示词创建。",
  Pink: "粉色",
  Plugins: "插件",
  "Installed plugins": "已安装插件",
  "Sidebar progressive disclosure": "侧边栏渐进展开",
  "In By project and By machine, show the first five groups in the current sort order, keep attention groups visible, and reveal ten more per click. Manually is unchanged.":
    "在按项目和按机器视图中，按当前排序先显示前五个分组，有注意力标记的分组始终可见，每次点击再展开十个。手动模式不变。",
  Providers: "模型提供方",
  Purple: "紫色",
  Red: "红色",
  "Rewrite localhost links": "改写 localhost 链接",
  "Setup guide": "设置向导",
  Settings: "设置",
  "Unsupported bb features": "目前尚未支持的bb功能",
  "Show again": "再次显示",
  "Show unhandled provider events": "显示未处理的提供方事件",
  "Steer running threads on Enter": "按 Enter 调整运行中的任务",
  System: "系统",
  Teal: "青色",
  Theme: "主题",
  "Tint browser tabs to tell instances apart.":
    "给浏览器标签页着色，方便区分不同实例。",
  "Usage limits": "使用额度",
  "Your provider subscription usage.": "查看模型提供方订阅额度的使用情况。",
  "Usage limits machine": "额度统计机器",
  "Reload usage data": "重新加载额度数据",
  "Reloading usage data": "正在重新加载额度数据",
  "Couldn't load usage right now. Make sure the selected machine is connected, then reload usage.":
    "目前无法加载额度数据。请确认所选机器已连接，然后重新加载。",
  "Loading usage…": "正在加载额度数据…",
  "Usage unavailable.": "额度数据不可用。",
  "No usage limits reported for this plan.": "此套餐没有报告额度限制。",
  "Run `codex` to sign in and see your usage.": "运行 `codex` 登录后查看额度。",
  "Your Codex session expired. Run `codex`, then reload usage.":
    "Codex 会话已过期。请运行 `codex`，然后重新加载额度。",
  "Modified Codex": "Codex 魔改版",
  "Modified Grok": "Grok 魔改版",
  "Open Settings → Modified Codex and sign in from this app.":
    "打开设置 → Codex 魔改版，在本应用内登录。",
  "Your Modified Codex session expired. Open Settings → Modified Codex and sign in again.":
    "Codex 魔改版会话已过期。请打开设置 → Codex 魔改版 重新登录。",
  "Open Settings → Modified Grok and sign in from this app.":
    "打开设置 → Grok 魔改版，在本应用内登录。",
  "Your Modified Grok session expired. Open Settings → Modified Grok and sign in again.":
    "Grok 魔改版会话已过期。请打开设置 → Grok 魔改版 重新登录。",
  "Run `claude` to sign in and see your usage.":
    "运行 `claude` 登录后查看额度。",
  "Your Claude session expired. Run `claude`, then reload usage.":
    "Claude 会话已过期。请运行 `claude`，然后重新加载额度。",
  "Run `cursor-agent login` to sign in and see your usage.":
    "运行 `cursor-agent login` 登录后查看额度。",
  "Your Cursor session expired. Run `cursor-agent login`, then reload usage.":
    "Cursor 会话已过期。请运行 `cursor-agent login`，然后重新加载额度。",
  "Resetting now": "正在重置",
  "Resets in {minutes} min": "{minutes} 分钟后重置",
  "Resets in {hours} hr": "{hours} 小时后重置",
  "Resets in {hours} hr {minutes} min": "{hours} 小时 {minutes} 分钟后重置",
  "Resets {time}": "重置时间：{time}",
  "{percent}% used": "已使用 {percent}%",
  Updates: "更新",
  "Walk through agent detection and adding projects again.":
    "重新完成 Agent 检测和添加项目向导。",
  Yellow: "黄色",
  "Anonymous telemetry is enabled by BB_TELEMETRY=true for production runs. Set BB_TELEMETRY=false and restart to disable it.":
    "生产运行已通过 BB_TELEMETRY=true 开启匿名遥测。设置 BB_TELEMETRY=false 并重启即可关闭。",
  "BB_TELEMETRY=false explicitly keeps anonymous telemetry disabled.":
    "BB_TELEMETRY=false 已显式关闭匿名遥测。",
  "This private build sends no anonymous telemetry. Set BB_TELEMETRY=true before startup to opt in.":
    "这个私有版本默认不发送匿名遥测。如需开启，请在启动前设置 BB_TELEMETRY=true。",
  "Open web links inside ThinkDeepWide.": "在 ThinkDeepWide 内打开网页链接。",
  "Point localhost links at this host.": "将 localhost 链接指向当前机器。",
  "Prevent system idle sleep while ThinkDeepWide is running. Closing the lid or choosing Sleep still sleeps the Mac.":
    "ThinkDeepWide 运行时阻止系统因空闲进入睡眠；合盖或手动选择睡眠仍会让 Mac 休眠。",
  "Use Enter to steer the current run and Command+Enter to queue a follow-up.":
    "按 Enter 调整当前运行，按 Command+Enter 将后续消息加入队列。",
  "Show raw provider events ThinkDeepWide does not recognize. Development builds always show these events.":
    "显示 ThinkDeepWide 无法识别的原始提供方事件；开发版本始终显示这些事件。",
  "Codex memory": "Codex 记忆",
  "Claude Code memory": "Claude Code 记忆",
  "Allow Codex to recall existing memories and generate new memories from ThinkDeepWide threads.":
    "允许 Codex 读取既有记忆，并从 ThinkDeepWide 任务中生成新记忆。",
  "Allow Claude Code to read and write its native auto-memory for ThinkDeepWide threads.":
    "允许 Claude Code 在 ThinkDeepWide 任务中读写其原生自动记忆。",
  "Prevent Codex from starting native subagents so agents use ThinkDeepWide for delegation.":
    "阻止 Codex 启动原生子 Agent，使 Agent 通过 ThinkDeepWide 分派任务。",
  "Hide Claude Code's native Task tool so agents use ThinkDeepWide for delegation.":
    "隐藏 Claude Code 的原生 Task 工具，使 Agent 通过 ThinkDeepWide 分派任务。",
  "Hide Claude Code's native Workflow tool for ThinkDeepWide threads.":
    "在 ThinkDeepWide 任务中隐藏 Claude Code 的原生 Workflow 工具。",
  "Route Claude Code through CLI-style traffic.":
    "让 Claude Code 使用 CLI 风格的流量路径。",
  "Enable Extensions for managing skills and plugins. Automations stay in the Plugins section beside threads, and installed skills and plugin runtimes keep working while it is off.":
    "启用扩展管理技能和插件。自动化仍保留在任务旁的插件区域；关闭此项时，已安装技能和插件运行时仍可继续工作。",
  "dev-only": "仅开发",
  "ThinkDeepWide (built-in)": "ThinkDeepWide（内置）",
  "Built-in preview": "内置预览",
  child: "子任务",
  "Child threads": "子任务",
  "Chat with other ThinkDeepWide users and follow development on GitHub.":
    "与其他 ThinkDeepWide 用户交流，并在 GitHub 上关注开发进展。",
  "Default opener for .{extension} files": ".{extension} 文件的默认打开方式",
  Discord: "Discord",
  "From the {pluginId} plugin.": "来自 {pluginId} 插件。",
  GitHub: "GitHub",
  "Join Discord": "加入 Discord",
  "Follow development, report issues, and view releases on GitHub.":
    "在 GitHub 关注开发动态、提交问题并查看发布版本。",
  "Join the server for support, feedback, and announcements.":
    "加入服务器以获取支持、提交反馈并接收公告。",
  "Load more": "加载更多",
  "Loading archived threads…": "正在加载已归档任务…",
  "Loading…": "正在加载…",
  "Projects, sections, and nested threads.": "项目、分区和嵌套任务。",
  "Root threads": "根任务",
  "Search archived threads": "搜索已归档任务",
  "Search archived threads…": "搜索已归档任务…",
  Sidebar: "侧边栏",
  "Sidebar thread list": "侧边栏任务列表",
  "Source code, issues, and releases for ThinkDeepWide.":
    "ThinkDeepWide 的源代码、Issue 和发布版本。",
  "Unknown project": "未知项目",
  Unarchive: "恢复",
  "Unarchive thread": "恢复任务",
  "Restoring…": "正在恢复…",
  "View on GitHub": "在 GitHub 查看",
  "Which thread list fills the sidebar on this device.":
    "选择这台设备的侧边栏所显示的任务列表。",
  "Which viewer opens each file type in the right panel. Right-click a file link for a one-off choice.":
    "选择右侧面板用于打开各类文件的查看器；右键单击文件链接可临时选择其他方式。",
  ".{extension} files": ".{extension} 文件",
  "{count} thread": "{count} 个任务",
  "{count} threads": "{count} 个任务",
  "{count} project": "{count} 个项目",
  "{count} projects": "{count} 个项目",
  "{name} actions": "{name} 的操作",
  "Accept Edits": "自动接受编辑",
  "Approve for me": "自动审批",
  "Choose a new name for {name}.": "为 {name} 选择新名称。",
  "Computers that can run your tasks. Pair a machine to run projects and threads on it.":
    "能够运行任务的计算机。配对机器后即可在其上运行项目和任务。",
  "Computers that can run your tasks. Pair another computer, or add an SSH host from ~/.ssh/config.":
    "能够运行任务的计算机。可以配对另一台电脑，或从 ~/.ssh/config 添加 SSH 主机。",
  "Couldn't remove {name}.": "无法移除 {name}。",
  "Couldn't rename the machine.": "无法重命名机器。",
  "Full Access": "完全访问",
  "last seen {time}": "最后在线于 {time}",
  Linux: "Linux",
  Machine: "机器",
  "Machine name": "机器名称",
  macOS: "macOS",
  "No machines yet.": "还没有机器。",
  "Needs update · daemon protocol {daemon} · server protocol {server}":
    "需要更新 · 守护进程协议 {daemon} · 服务器协议 {server}",
  Offline: "离线",
  "Offline · last seen {time}": "离线 · 最后在线于 {time}",
  Online: "在线",
  primary: "主机器",
  "Open {name}": "打开 {name}",
  "Permission limit": "权限上限",
  "Remove {name}?": "移除 {name}？",
  "Remove machine": "移除机器",
  Rename: "重命名",
  "Rename machine": "重命名机器",
  "Retry update": "重试更新",
  "Retrying update…": "正在重试更新…",
  "Run this on the machine you want to add. It pairs the machine to this server and keeps it available for your projects.":
    "在要添加的机器上运行此命令。它会将该机器与此服务器配对，并让项目可以持续使用它。",
  "Set up a project on it →": "在这台机器上设置项目 →",
  "This machine runs ThinkDeepWide and can't be removed.":
    "这台机器正在运行 ThinkDeepWide，无法移除。",
  "ThinkDeepWide's primary machine can't be removed.":
    "ThinkDeepWide 的主机器不能移除。",
  "This revokes {name}'s access to this server. Project checkouts stay on its disk, but its environments become read-only history and it can't run new work until it's paired again.":
    "这会撤销 {name} 对此服务器的访问权限。项目检出仍保留在该机器的磁盘上，但其环境将变为只读历史；重新配对之前无法运行新任务。",
  "This removes {name} from ThinkDeepWide. Project folders stay on its disk. ThinkDeepWide project records on this machine are deleted, and it can't run new work until you add it again.":
    "这会把 {name} 从 ThinkDeepWide 里移除。项目文件夹仍留在那台机器的磁盘上。这台机器上的 ThinkDeepWide 项目记录会被删除；再次添加之前无法运行新任务。",
  "Update retry requested for {name}": "已请求 {name} 重试更新",
  "Try again": "重试",
  "Waiting for the machine to connect…": "正在等待机器连接…",
  "{name} connected": "{name} 已连接",
  "This installs ThinkDeepWide, enrolls the daemon, and configures it to reconnect automatically on the other machine.":
    "此命令会在另一台机器上安装 ThinkDeepWide、注册守护进程，并将其配置为自动重新连接。",
  Unavailable: "不可用",
  WSL: "WSL",
  "Voice Input": "语音输入",
  Microphone: "麦克风",
  "System default": "系统默认",
  Unsupported: "不支持",
  "Unavailable microphone": "不可用的麦克风",
  "This browser does not expose microphone devices.":
    "此浏览器不提供麦克风设备。",
  "Loading microphones.": "正在加载麦克风。",
  "Selected microphone is unavailable.": "所选麦克风不可用。",
  "No microphones found.": "未找到麦克风。",
  "Used for prompt voice input.": "用于通过语音输入提示词。",
  "Loading microphones": "正在加载麦克风",
  "Load microphones": "加载麦克风",
  Skills: "技能",
  "ThinkDeepWide CLI skills": "ThinkDeepWide CLI 技能",
  "Install ThinkDeepWide CLI skills": "安装 ThinkDeepWide CLI 技能",
  "Install them into ~/.agents/skills and ~/.claude/skills so agents outside ThinkDeepWide can use the ThinkDeepWide CLI.":
    "将其安装到 ~/.agents/skills 和 ~/.claude/skills，让 ThinkDeepWide 之外的 Agent 也能使用 ThinkDeepWide CLI。",
  "Connect a machine to install them into ~/.agents/skills and ~/.claude/skills.":
    "连接一台机器后，即可将其安装到 ~/.agents/skills 和 ~/.claude/skills。",
  Installed: "已安装",
  "Installed on {count} machines": "已在 {count} 台机器上安装",
  "Installed on {installed} of {total} machines":
    "已在 {total} 台机器中的 {installed} 台上安装",
  "Out of date": "版本过旧",
  "Not installed": "未安装",
  Install: "安装",
  "Installing…": "正在安装…",
  "Choose the machines to install them onto. Each one gets the skills in ~/.agents/skills and ~/.claude/skills, replacing any copy already there.":
    "选择要安装技能的机器。每台机器都会将技能安装到 ~/.agents/skills 和 ~/.claude/skills，并替换已有副本。",
  "The skills go in ~/.agents/skills and ~/.claude/skills on {name}, replacing any copy already there.":
    "技能将安装到 {name} 上的 ~/.agents/skills 和 ~/.claude/skills，并替换已有副本。",
  "this machine": "这台机器",
  Disconnected: "未连接",
  Cancel: "取消",
  "Installed the ThinkDeepWide CLI skills on {names}":
    "已在 {names} 上安装 ThinkDeepWide CLI 技能",
  "BB Official": "BB 官方",
  "Failed to copy path.": "复制路径失败。",
  "Copy plugin path: {path}": "复制插件路径：{path}",
  "Loading plugins": "正在加载插件",
  "Plugin not found.": "未找到插件。",
  "Updates with ThinkDeepWide": "随 ThinkDeepWide 一同更新",
  "Install date unavailable": "安装日期不可用",
  Edit: "编辑",
  "Open source": "打开源代码",
  "No editor configured": "尚未配置编辑器",
  "Remove from ThinkDeepWide": "从 ThinkDeepWide 移除",
  Uninstall: "卸载",
  "Included with ThinkDeepWide; disable this plugin instead.":
    "此插件包含在 ThinkDeepWide 中；请改为停用插件。",
  Enable: "启用",
  Disable: "停用",
  About: "关于",
  "This plugin does not describe itself.": "此插件没有提供说明。",
  Release: "版本",
  Delivery: "交付方式",
  Version: "版本号",
  Update: "更新",
  "Background services": "后台服务",
  "Scheduled jobs": "计划任务",
  "The update check did not complete.": "更新检查未完成。",
  "Checking…": "正在检查…",
  Downloaded: "已下载",
  Relaunch: "重新启动",
  "Downloading in the background…": "正在后台下载…",
  "Download failed": "下载失败",
  "Update ready. Restart to install.": "更新已就绪，重启即可安装。",
  "ThinkDeepWide update available": "ThinkDeepWide 有可用更新",
  "Download from website": "从官网下载",
  "Update could not be downloaded or verified.": "更新下载或校验失败。",
  Retry: "重试",
  Available: "有可用更新",
  "Development mode": "开发模式",
  "Upgrade command copied": "升级命令已复制",
  "Couldn't copy upgrade command": "无法复制升级命令",
  "Update needed": "需要更新",
  "Agent update required": "需要更新 Agent",
  "Retrying…": "正在重试…",
  "Can't connect — its ThinkDeepWide agent is out of date":
    "无法连接——这台机器的 ThinkDeepWide Agent 版本过旧",
  "Usually it updates itself.": "通常它会自动更新。",
  Connected: "已连接",
  "Offline — connect to check for updates": "离线——连接后才能检查更新",
  "Couldn't check provider CLIs on this machine.":
    "无法检查这台机器上的模型提供方 CLI。",
  "Checking provider CLIs…": "正在检查模型提供方 CLI…",
  "Running…": "正在运行…",
  Queued: "已排队",
  "Checked {time}": "检查于 {time}",
  "Check for updates": "检查更新",
  "What's new": "更新说明",
  "Connected machines follow the server version automatically.":
    "已连接的机器会自动跟随服务器版本。",
  "Relaunch failed": "重新启动失败",
  "Update retry failed": "重试更新失败",
  "Update all ({count})": "全部更新（{count}）",
  "{count} machine can't connect": "{count} 台机器无法连接",
  "{count} machines can't connect": "{count} 台机器无法连接",
  "{count} machine was not checked": "{count} 台机器尚未检查",
  "{count} machines were not checked": "{count} 台机器尚未检查",
  "Checking {count} machine…": "正在检查 {count} 台机器…",
  "Checking {count} machines…": "正在检查 {count} 台机器…",
  "{count} update in progress": "{count} 项更新正在进行",
  "{count} updates in progress": "{count} 项更新正在进行",
  "{count} machine, all in sync": "{count} 台机器，均已同步",
  "{count} machines, all in sync": "{count} 台机器，均已同步",
  "Select…": "请选择…",
  Select: "请选择",
  "Select a project…": "请选择项目…",
  "Select a project": "请选择项目",
  "[set]": "[已设置]",
  "[not set]": "[未设置]",
  secret: "密钥",
  "Plugin settings saved": "插件设置已保存",
  "Saving plugin settings failed": "保存插件设置失败",
  "Save settings": "保存设置",
  "Settings are unavailable while the plugin is {status}.":
    "插件处于 {status} 状态时无法修改设置。",
  "Enable this plugin to edit its settings.": "启用此插件后即可修改设置。",
  "Toggle Sidebar": "显示或隐藏侧边栏",
  "Customize ThinkDeepWide to your liking with plugins.":
    "通过插件按需扩展 ThinkDeepWide。",
  Browse: "浏览",
  "Create a plugin": "创建插件",
  "Add plugin": "添加插件",
  "Other installed plugins ({count})": "其他已安装插件（{count}）",
  "This phone": "本机手机",
  "This device": "本设备",
  "Plugin marketplaces": "插件市场",
  "SSH connections": "SSH 连接",
  "SSH connections from this Mac": "从这台 Mac 发起的 SSH 连接",
  "Add SSH connection": "添加 SSH 连接",
  "Add SSH host": "添加 SSH 主机",
  "Pair another computer": "配对另一台电脑",
  "This computer will appear as {name}.": "这台电脑会显示为 {name}。",
  "The first connection can take a few minutes while Codex and Grok are installed there. You can keep using this Mac.":
    "第一次连接可能要几分钟，把 Codex 和 Grok 装到那台电脑上。这段时间你可以继续用这台 Mac。",
  Add: "添加",
  Connecting: "正在连接",
  "Connecting to {name}…": "正在连接 {name}…",
  "Opening SSH to {name}…": "正在打开到 {name} 的 SSH…",
  "Checking engines on {name}…": "正在检查 {name} 上的引擎…",
  "Installing Codex on {name}…": "正在把 Codex 安装到 {name}…",
  "Installing Grok on {name}…": "正在把 Grok 安装到 {name}…",
  "Starting {name}…": "正在启动 {name}…",
  "Couldn't connect to {name}": "无法连接到 {name}",
  Restart: "重新连接",
  Remove: "移除",
  "Restart to refresh the SSH tunnel": "重新连接以刷新 SSH 隧道",
  "No SSH connections yet.": "还没有 SSH 连接。",
  "No Host entries in ~/.ssh/config.": "~/.ssh/config 里没有 Host 条目。",
  "Choose an SSH host": "选择 SSH 主机",
  "Remote tunnel port": "远程隧道端口",
  "Optional start command": "可选启动命令",
  "Run this command over SSH after the tunnel is up. Leave empty to only open the tunnel.":
    "隧道建立后通过 SSH 运行这条命令。留空则使用默认的 host daemon 启动方式。",
  "SSH connections let this ThinkDeepWide server reach a remote host daemon through your local SSH config.":
    "SSH 连接用本机 SSH 配置把这台 ThinkDeepWide Server 接到远程 host daemon。",
  "Open the SSH connection": "打开 SSH 连接",
  "SSH is unavailable in the browser helper.": "当前环境无法管理 SSH 连接。",
  "Failed to start SSH connection.": "无法启动 SSH 连接。",
  "Failed to stop SSH connection.": "无法停止 SSH 连接。",
  "SSH host is already added.": "这个 SSH 主机已经添加过了。",
  "Unknown SSH host alias.": "未知的 SSH 主机别名。",
  "{section} settings": "{section}设置",
  "Default thread followup behavior": "任务后续消息的默认行为",
  "What Enter does in the prompt box while the thread runs.":
    "设置任务运行时，在输入框按 Enter 的行为。",
  Queue: "排队",
  Steer: "介入",
  "Enter adds a follow-up. It runs when the agent stops. Command+Enter steers the run.":
    "Enter 会加入后续消息，等 Agent 停下后再运行。Command+Enter 会立刻介入当前运行。",
  "Enter steers the run now. Command+Enter adds a follow-up for later.":
    "Enter 会立刻介入当前运行。Command+Enter 会把后续消息加入队列。",
  "Streamer mode": "主播模式",
  "Hide the custom models from config.json in every model picker, so a screen share does not show them.":
    "在所有模型选择器中隐藏 config.json 里的自定义模型，避免屏幕共享时露出它们。",
  "Worktree branch prefix": "Worktree 分支前缀",
  "ThinkDeepWide puts this in front of every branch it creates for a worktree, such as {example}. Leave it empty for no prefix.":
    "ThinkDeepWide 会把此前缀加到它为 worktree 创建的每个分支前面，例如 {example}。留空表示不加前缀。",
  "This prefix cannot start a valid git branch name.":
    "此前缀无法构成合法的 git 分支名。",
  "No prefix": "无前缀",
  "Local editor integration": "本地编辑器集成",
  "Your browser blocked access to ThinkDeepWide on this device. Allow local network access for this site in browser settings, then reload ThinkDeepWide.":
    "浏览器已阻止本设备上的 ThinkDeepWide 访问。请在浏览器设置中允许此站点的本地网络访问，然后重新加载 ThinkDeepWide。",
  "ThinkDeepWide couldn’t connect to its local editor helper. Make sure the ThinkDeepWide desktop app or CLI is running on this device, then retry. If it is already running, a remote browser origin may need to be configured.":
    "ThinkDeepWide 无法连接到本地编辑器助手。请确认本机已运行 ThinkDeepWide 桌面应用或 CLI，然后重试。如果已经在运行，可能还需要配置远程浏览器来源。",
  "Connect this browser to ThinkDeepWide on this device so it can discover installed editors. ThinkDeepWide only contacts the local helper after you choose Enable; your browser may ask for local network access.":
    "把这个浏览器连到本机 ThinkDeepWide，才能发现已安装的编辑器。只有在你选择启用后，ThinkDeepWide 才会联系本地助手；浏览器可能会询问本地网络访问权限。",
  "Enabling…": "正在启用…",
  Blocked: "已阻止",
  "Changelog preview": "更新说明预览",
  "Show the latest release notes as a compact preview on the Updates page.":
    "在更新页面以紧凑预览显示最新发行说明。",
  "Edit messages": "编辑消息",
  "Edit a sent message and replace the conversation from that point. Workspace changes are kept.":
    "编辑已发送的消息，并从该处替换对话。工作区改动会保留。",
  "Mobile app": "移动应用",
  "Pair the bb mobile app over bb connect: shows Add mobile device under Remote access and enables bb connect machine-code.":
    "通过 bb connect 配对 ThinkDeepWide 移动应用：会在远程访问下显示添加移动设备，并启用 bb connect machine-code。",
  "Timeline windowing": "时间线窗口化",
  "Mount only nearby rows in long timelines and expanded timeline details.":
    "在长时间和展开的时间线详情中只挂载附近的行。",
  Automatic: "自动",
  "Automatic ({title})": "自动（{title}）",
  "Currently using {title} from {pluginId}.":
    "当前使用来自 {pluginId} 的 {title}。",
  "Choose automatic activation, ThinkDeepWide's list, or a specific plugin on this device.":
    "在这台设备上选择自动启用、ThinkDeepWide 列表，或指定插件。",
  "Native New thread, Search, Extensions, and plugin panels.":
    "原生的新建任务、搜索、扩展和插件面板。",
  Navigation: "导航",
  "Choose who arranges the host-owned sidebar destinations on this device.":
    "选择由谁安排这台设备上由宿主拥有的侧边栏入口。",
  "Sidebar navigation": "侧边栏导航",
  "Fade inactive splits": "淡化未聚焦分栏",
  "Fade out splits that do not have focus.": "淡化没有焦点的分栏。",
  "Message text": "消息文字",
  "Changes conversation text only. Window chrome stays the same size.":
    "只改变对话文字大小。窗口框架保持不变。",
  Language: "语言",
  "Computer Use": "Computer Use",
  "Search settings": "搜索设置",
  "Clear search": "清除搜索",
  "No settings match “{query}”.": "没有匹配“{query}”的设置。",
  "The quick brown fox Aa 12": "The quick brown fox 中英混排 Aa 12",
  "const alignment = [0, O, l, I, 1]; // Font preview":
    "const 对齐 = [0, O, l, I, 1]; // 字体预览",
  "Interface font": "界面字体",
  "Latin UI uses the system stack. Chinese uses the fallback font.":
    "西文界面用系统字体栈。中文用回退字体。",
  "Monospace font": "等宽字体",
  "Code, diffs, the editor, and the terminal.":
    "用于代码、差异、编辑器和终端。",
  "Chinese fallback": "中文回退",
  "Used when the interface or monospace font is missing a glyph.":
    "界面或等宽字体缺字时使用。",
  Platform: "随平台",
  "System Mono": "系统等宽",
  Medium: "中等",
  Large: "较大",
  "Extra large": "特大",
  "Source code": "源代码",
  "Choose automatic activation, ThinkDeepWide's viewer, or a specific plugin on this device.":
    "在这台设备上选择自动启用、ThinkDeepWide 查看器，或指定插件。",
  "Syntax highlighting and gutters from the ThinkDeepWide code theme.":
    "使用 ThinkDeepWide 代码主题的语法高亮和行号槽。",
  Diffs: "差异",
  "Applies to file diffs in threads, the diff panel, and plugin views.":
    "应用于任务中的文件差异、差异面板和插件视图。",
  "Unified and split diffs from the ThinkDeepWide code theme.":
    "使用 ThinkDeepWide 代码主题的 unified 和 split 差异视图。",
  "Set the default agent and its order in provider pickers. Configure each provider on its plugin page under Plugins.":
    "设置默认 Agent 及其在提供方选择器中的顺序。请在插件下的对应插件页配置每个提供方。",
  "Loading providers…": "正在加载模型提供方…",
  "No agent provider is enabled. Enable a provider plugin under Plugins.":
    "尚未启用任何 Agent 提供方。请在插件中启用提供方插件。",
  "Make default": "设为默认",
  "Reorder {name}": "调整 {name} 的顺序",
  "ThinkDeepWide reads plugin catalogs from these marketplaces. Adding one validates and caches its catalog; it never installs, updates, or runs plugin code.":
    "ThinkDeepWide 从这些市场读取插件目录。添加市场只会校验并缓存目录，不会安装、更新或运行插件代码。",
  "Marketplace source": "市场来源",
  "Automatically use matching plugins, or choose a viewer for each file type. Right-click a file link for a one-off choice.":
    "自动使用匹配的插件，或为每种文件类型选择查看器。右键单击文件链接可临时选择其他方式。",
  "Palettes change ThinkDeepWide's colors, including syntax colors in diffs and file previews. Choose a built-in palette or create one from a prompt.":
    "配色会改变 ThinkDeepWide 的颜色，包括差异和文件预览里的语法颜色。可以选择内置配色，也可以通过提示词创建。",
  "MCP servers": "MCP 服务",
  "Manage Model Context Protocol servers on each Host.":
    "管理每个 Host 上的 Model Context Protocol 服务。",
  Host: "Host",
  Provider: "模型提供方",
  Thread: "任务",
  "Host configuration": "主机配置",
  "Select a Host": "选择 Host",
  "Select a provider": "选择模型提供方",
  "Select a thread": "选择任务",
  "Loading MCP servers…": "正在加载 MCP 服务…",
  "Runtime status": "运行状态",
  Authentication: "身份验证",
  Tools: "工具",
  Resources: "资源",
  Templates: "模板",
  "Not observed": "未观测",
  "Not started": "未启动",
  Starting: "启动中",
  "Authentication required": "需要身份验证",
  Failed: "失败",
  Cancelled: "已取消",
  Disabled: "已禁用",
  Unknown: "未知",
  "Not logged in": "未登录",
  "Bearer token": "Bearer token",
  OAuth: "OAuth",
  "Logged in": "已登录",
  "Log in": "登录",
  "Waiting for authorization…": "等待授权…",
  "Open authorization page": "打开授权页面",
  "Authorization link unavailable after refresh. Start login again.":
    "刷新后授权链接不可用，请重新开始登录。",
  "Cancel login": "取消登录",
  "Cancelling…": "正在取消…",
  "Operation interrupted. Try again.": "操作已中断。请重试。",
  "Retry login": "重试登录",
  "Reload MCP configuration": "重新加载 MCP 配置",
  "Reloading MCP configuration…": "正在重新加载 MCP 配置…",
  "MCP configuration reloaded for {count} threads.":
    "已为 {count} 个任务重新加载 MCP 配置。",
  "Could not load MCP servers.": "无法加载 MCP 服务。",
  "Could not start login.": "无法开始登录。",
  "Could not cancel login.": "无法取消登录。",
  "Could not reload MCP configuration.": "无法重新加载 MCP 配置。",
  "No MCP servers configured.": "没有已配置的 MCP 服务。",
  "This provider does not support MCP servers.":
    "此模型提供方不支持 MCP 服务。",
  "Choose a Host and provider to inspect MCP servers.":
    "请选择 Host 和模型提供方以查看 MCP 服务。",
  "Runtime status is only observed for a selected thread.":
    "只有选择具体任务后才能观测运行状态。",
  "Default Host scope reads configuration and authentication; runtime status is not observed.":
    "默认 Host 范围读取配置和身份验证状态；运行状态未观测。",
  Service: "服务",
  Operation: "操作",
  Pending: "等待中",
  Succeeded: "已成功",
  Interrupted: "已中断",
  "Operation failed: {error}": "操作失败：{error}",
  "Operation in progress": "操作进行中",
  "No Host available.": "没有可用的 Host。",
  "This machine": "这台机器",
  Primary: "主机器",
  "Bundled engines": "内置引擎",
  "Optional CLIs": "可选 CLI",
  "Machine information": "机器信息",
  "Machine updates": "机器更新",
  "Update cache": "更新缓存",
  "Keeps one installed-version package for future updates. Clearing it does not delete your conversations.":
    "保留一个已安装版本的安装包，方便以后更新。清理缓存不会删除你的对话。",
  "Cached package": "缓存的安装包",
  "Clear cache": "清理缓存",
  "Couldn't clear update cache": "无法清理更新缓存",
  "Danger zone": "危险操作",
  Projects: "项目",
  "Unavailable while offline": "离线时不可用",
  "Status unavailable": "状态不可用",
  "None installed": "未安装",
  None: "无",
  "Up to date": "已是最新",
  "{count} to fix": "{count} 项待处理",
  "paired {time}": "配对于 {time}",
  "Machine is no longer paired.": "这台机器已取消配对。",
  "Couldn't change the permission limit for {name}.":
    "无法更改 {name} 的权限上限。",
  "Highest permission mode any thread on the selected machine may run with. Threads that ask for more resolve down to it, and a provider that supports nothing this low can't run here.":
    "该机器上任何任务允许使用的最高权限。超出部分会降到此上限；若提供方不支持这么低的权限，就不能在这台机器上运行。",
  "Applies edits inside the workspace automatically. Anything beyond the workspace asks you first.":
    "工作区内的编辑会自动应用。超出工作区的操作会先询问你。",
  "Same workspace sandbox, with requests reviewed automatically. High-risk actions can still come back to you.":
    "同样的工作区沙箱，请求会自动审批。高风险操作仍可能交回给你。",
  "No sandbox and no approvals — the agent can run anything on your machine.":
    "没有沙箱，也不再审批——Agent 可以在这台机器上执行任何操作。",
  "Removes {name} from ThinkDeepWide. Project folders stay on its disk. ThinkDeepWide project records on this machine are deleted.":
    "会把 {name} 从 ThinkDeepWide 里移除。项目文件夹仍留在那台机器的磁盘上。这台机器上的 ThinkDeepWide 项目记录会被删除。",
  "Revokes {name}'s access to this server. Project checkouts stay on its disk.":
    "会撤销 {name} 对此服务器的访问权限。项目检出仍保留在该机器的磁盘上。",
  "Manage ThinkDeepWide, bundled engines, and optional provider CLIs across all machines.":
    "管理所有机器上的 ThinkDeepWide、内置引擎和可选提供方 CLI。",
  "ThinkDeepWide daemon": "ThinkDeepWide 守护进程",
  "ThinkDeepWide app": "ThinkDeepWide 应用",
  "Provider CLIs": "模型提供方 CLI",
  "Update didn't finish": "更新未完成",
  "Update this app to reconnect": "请更新本应用后再连接",
  "Couldn't check for updates": "无法检查更新",
  "View log": "查看日志",
  "No machines available.": "没有可用的机器。",
  "Update all": "全部更新",
  "Retry all": "全部重试",
  "Bulk update actions": "批量更新操作",
  "Open {name} settings": "打开 {name} 设置",
  "Relaunch ThinkDeepWide to finish updating":
    "重新启动 ThinkDeepWide 以完成更新",
  "Retry the download": "重试下载",
  "Copy the upgrade command": "复制升级命令",
  "Copy command": "复制命令",
  "View {name} update log": "查看 {name} 的更新日志",
  "Retry {name} on {host}": "在 {host} 上重试 {name}",
  "{action} {name} on {host}": "在 {host} 上{action} {name}",
  "Retry on {name} now": "立即在 {name} 上重试",
  "Check {name}'s CLIs again": "再次检查 {name} 的 CLI",
  "Update all {count} CLI tools": "更新全部 {count} 个 CLI",
  "Update all {count} machines now": "立即更新全部 {count} 台机器",
  "Retrying the update on {name}": "正在 {name} 上重试更新",
  "Retrying the update on {count} machines": "正在 {count} 台机器上重试更新",
  "the requested machine": "指定机器",
  Configuration: "配置",
  "Plugin details": "插件详情",
  "Loading plugin settings…": "正在加载插件设置…",
  "This plugin is not installed.": "未安装此插件。",
  "Could not save this setting": "无法保存此项设置",
  "Enter a finite number": "请输入有限数字",
  "Enabling {id} failed": "启用 {id} 失败",
  "Disabling {id} failed": "停用 {id} 失败",
  "Release, capabilities, and health live on": "版本、能力和健康状态见",
  "its plugin page": "插件页面",
  "This plugin is configured from": "此插件在",
  "its Settings page": "其设置页配置",
  "Loading providers and usage…": "正在加载模型提供方和额度…",
  "Couldn't load providers or usage right now.":
    "目前无法加载模型提供方或额度。",
  "No providers available.": "没有可用的模型提供方。",
  "Sign in to {name}, then reload usage.": "登录 {name}，然后重新加载额度。",
  "Your {name} session expired. Sign in again, then reload usage.":
    "{name} 会话已过期。请重新登录，然后重新加载额度。",
  "Update {name} before starting a thread.": "请先更新 {name} 再开始任务。",
} as const;

export type AppSettingsMessageKey = keyof typeof SETTINGS_MESSAGES_ZH_HANS;

export function appSettingsMessage(
  locale: AppLocale,
  key: AppSettingsMessageKey,
  variables: Readonly<Record<string, string | number>> = {},
): string {
  const source: string = locale === "en" ? key : SETTINGS_MESSAGES_ZH_HANS[key];
  return Object.entries(variables).reduce<string>(
    (message, [name, value]) => message.replaceAll(`{${name}}`, String(value)),
    source,
  );
}

function interpolateMessage(
  source: string,
  variables: Readonly<Record<string, string | number>>,
): string {
  return Object.entries(variables).reduce(
    (message, [name, value]) => message.replaceAll(`{${name}}`, String(value)),
    source,
  );
}

export function appSettingsMessageFromEnglish(
  locale: AppLocale,
  english: string,
  variables: Readonly<Record<string, string | number>> = {},
): string {
  if (locale === "en") {
    return interpolateMessage(english, variables);
  }
  if (!Object.hasOwn(SETTINGS_MESSAGES_ZH_HANS, english)) {
    throw new Error(`Missing zh-Hans settings translation for: ${english}`);
  }
  return appSettingsMessage(
    locale,
    english as AppSettingsMessageKey,
    variables,
  );
}

const SETTINGS_ENGLISH_ALIASES: Readonly<Record<string, string>> = {
  "Codex 魔改版": "Modified Codex",
  "Grok 魔改版": "Modified Grok",
};

export function localizeSettingsText(
  locale: AppLocale,
  english: string,
  variables: Readonly<Record<string, string | number>> = {},
): string {
  const canonical = SETTINGS_ENGLISH_ALIASES[english] ?? english;
  if (locale === "en" || !Object.hasOwn(SETTINGS_MESSAGES_ZH_HANS, canonical)) {
    return interpolateMessage(canonical, variables);
  }
  return appSettingsMessage(
    locale,
    canonical as AppSettingsMessageKey,
    variables,
  );
}

export function appMessage(
  locale: AppLocale,
  key: AppMessageKey,
  variables: Readonly<Record<string, string | number>> = {},
): string {
  return Object.entries(variables).reduce(
    (message, [name, value]) => message.replaceAll(`{${name}}`, String(value)),
    MESSAGES[locale][key],
  );
}

/** A provider enum must never leak directly into localized UI text. */
export function computerUseScrollDirectionLabel(
  locale: AppLocale,
  direction: ComputerUseScrollDirection,
): string {
  switch (direction) {
    case "up":
      return appMessage(locale, "computerUseDirectionUp");
    case "down":
      return appMessage(locale, "computerUseDirectionDown");
    case "left":
      return appMessage(locale, "computerUseDirectionLeft");
    case "right":
      return appMessage(locale, "computerUseDirectionRight");
  }
}

/** Failure codes are a stable, bounded Server contract; driver messages are not. */
export function computerUseFailureCodeLabel(
  locale: AppLocale,
  failureCode: ComputerUseFailureCode,
): string {
  switch (failureCode) {
    case "host-offline":
      return appMessage(locale, "computerUseFailureHostOffline");
    case "unsupported-platform":
      return appMessage(locale, "computerUseFailureUnsupportedPlatform");
    case "driver-missing":
      return appMessage(locale, "computerUseFailureDriverMissing");
    case "driver-signature-invalid":
      return appMessage(locale, "computerUseFailureDriverSignatureInvalid");
    case "driver-startup-failed":
      return appMessage(locale, "computerUseFailureDriverStartupFailed");
    case "permission-required":
      return appMessage(locale, "computerUseFailurePermissionRequired");
    case "permission-denied":
      return appMessage(locale, "computerUseFailurePermissionDenied");
    case "permission-revoked":
      return appMessage(locale, "computerUseFailurePermissionRevoked");
    case "screen-locked":
      return appMessage(locale, "computerUseFailureScreenLocked");
    case "target-resolution-failed":
      return appMessage(locale, "computerUseFailureTargetResolutionFailed");
    case "target-drift":
      return appMessage(locale, "computerUseFailureTargetDrift");
    case "user-intervened":
      return appMessage(locale, "computerUseFailureUserIntervened");
    case "cancelled":
      return appMessage(locale, "computerUseFailureCancelled");
    case "unknown-effect":
      return appMessage(locale, "computerUseFailureUnknownEffect");
    case "host-disconnected":
      return appMessage(locale, "computerUseFailureHostDisconnected");
    case "server-restarted":
      return appMessage(locale, "computerUseFailureServerRestarted");
    case "driver-failed":
      return appMessage(locale, "computerUseFailureDriverFailed");
    case "not-enabled":
      return appMessage(locale, "computerUseNotEnabled");
  }
}

export function appMessagesComplete(): boolean {
  const englishKeys = Object.keys(MESSAGES.en).sort();
  const chineseKeys = Object.keys(MESSAGES["zh-Hans"]).sort();
  return (
    englishKeys.join("\u0000") === chineseKeys.join("\u0000") &&
    Object.values(SETTINGS_MESSAGES_ZH_HANS).every(
      (message) => message.length > 0,
    )
  );
}

const CJK_CHAR = /[\u3400-\u9FFF\uF900-\uFAFF]/u;

export function appEnglishCatalogHasNoChinese(): boolean {
  return Object.values(MESSAGES.en).every((message) => !CJK_CHAR.test(message));
}

export function settingsEnglishCatalogHasNoChinese(): boolean {
  return Object.keys(SETTINGS_MESSAGES_ZH_HANS).every(
    (key) => !CJK_CHAR.test(key),
  );
}
