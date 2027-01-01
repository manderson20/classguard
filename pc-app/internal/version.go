// Package internal says which version this is.
package internal

// Version goes up with every release of the app. build.sh can set another one,
// to test updates.
var Version = "0.1.0"

// ReleaseKey is the public key that signs releases, set by build.sh. This app only
// installs updates signed with it. Without one it doesn't update itself.
var ReleaseKey string
