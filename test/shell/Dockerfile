FROM registry.fedoraproject.org/fedora:45
RUN dnf -y install gnome-shell gnome-settings-daemon gjs libsoup3 libadwaita dconf mesa-dri-drivers dbus-daemon dbus-tools shadow-utils util-linux unzip adwaita-icon-theme xkeyboard-config xorg-x11-server-Xvfb xauth xdotool glibc-langpack-en glibc-langpack-ru glibc-langpack-de glibc-langpack-es glibc-langpack-pt python3-pillow && dnf clean all
RUN useradd -m -u 1000 shelltest && install -d -m 0700 -o shelltest -g shelltest /run/user/1000
COPY entrypoint.sh run.sh capture-session.sh distribution-settings.sh /opt/bitcoin-test/
COPY compiled/ /opt/bitcoin-test/compiled/
ENV XDG_RUNTIME_DIR=/run/user/1000 XDG_SESSION_TYPE=wayland GNOME_SHELL_SESSION_MODE=user LIBGL_ALWAYS_SOFTWARE=1 GALLIUM_DRIVER=llvmpipe META_DBUS_RUNNER_DISABLE_LOGIND_PASSTHROUGH=1
ENTRYPOINT ["bash", "/opt/bitcoin-test/entrypoint.sh"]
