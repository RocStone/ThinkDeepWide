# Model each accepted direct user Turn as a Tree Node

The product models a Tree Node as one accepted direct user prompt and its resulting conversation
point, rather than as a bb Thread or provider Execution Thread. Sequential Nodes can share one
execution branch; sending from a historical or incompatible busy Node creates a new branch. This
keeps every user-visible research question navigable without promoting Working output or tool events
to Nodes, and it invalidates the earlier one-card-per-Thread persistence slice tracked by
`rbbt-7cr.3.1`.
