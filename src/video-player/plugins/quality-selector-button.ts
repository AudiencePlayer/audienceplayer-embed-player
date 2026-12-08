function qualityLevels(player: any): any {
    return typeof player.qualityLevels === 'function' ? player.qualityLevels() : null;
}

function isAuto(levels: any): boolean {
    for (let index = 0; index < levels.length; index++) {
        if (!levels[index].enabled) {
            return false;
        }
    }
    return true;
}

function setAuto(levels: any) {
    for (let index = 0; index < levels.length; index++) {
        levels[index].enabled = true;
    }
}

function setQuality(levels: any, selectedLevel: any) {
    for (let index = 0; index < levels.length; index++) {
        levels[index].enabled = levels[index] === selectedLevel;
    }
}

function isSelectedQuality(levels: any, selectedLevel: any): boolean {
    return !isAuto(levels) && selectedLevel.enabled;
}

function qualityLabel(level: any): string {
    return level.height ? `${level.height}p` : level.label || 'Unknown';
}

export function createQualitySelectorPlugin(videojsInstance: any) {
    const MenuButton = videojsInstance.getComponent('MenuButton');
    const MenuItem = videojsInstance.getComponent('MenuItem');

    class AutoQualityMenuItem extends MenuItem {
        constructor(player: any, options: any) {
            const levels = qualityLevels(player);
            options.label = 'Auto';
            options.selected = !!levels && isAuto(levels);
            super(player, options);
            this.on(player, 'qualityselectionchange', () => this.selected(isAuto(levels)));
        }

        handleClick() {
            super.handleClick();
            const levels = qualityLevels(this.player_);
            if (levels) {
                setAuto(levels);
                this.player_.trigger('qualityselectionchange');
            }
        }
    }

    class QualityMenuItem extends MenuItem {
        private level: any;

        constructor(player: any, options: any) {
            const levels = qualityLevels(player);
            options.label = qualityLabel(options.level);
            options.selected = !!levels && isSelectedQuality(levels, options.level);
            super(player, options);
            this.level = options.level;
            this.on(player, 'qualityselectionchange', () => this.selected(isSelectedQuality(levels, this.level)));
        }

        handleClick() {
            super.handleClick();
            const levels = qualityLevels(this.player_);
            if (levels) {
                setQuality(levels, this.level);
                this.player_.trigger('qualityselectionchange');
            }
        }
    }

    class QualitySelectorButton extends MenuButton {
        private levels: any;
        private updateMenu: () => void;

        constructor(player: any, options: any) {
            super(player, options);
            this.levels = qualityLevels(player);
            this.updateMenu = () => this.update();
            if (this.levels) {
                this.levels.addEventListener('addqualitylevel', this.updateMenu);
                this.levels.addEventListener('removequalitylevel', this.updateMenu);
            }
            this.on(player, 'qualityselectionchange', this.updateMenu);
            this.on('dispose', () => {
                if (this.levels) {
                    this.levels.removeEventListener('addqualitylevel', this.updateMenu);
                    this.levels.removeEventListener('removequalitylevel', this.updateMenu);
                }
            });
        }

        createItems(items: any[] = []) {
            const levels = qualityLevels(this.player_);
            if (!levels || levels.length < 2) {
                return items;
            }

            items.push(new AutoQualityMenuItem(this.player_, {selectable: true, multiSelectable: false}));
            for (let index = 0; index < levels.length; index++) {
                items.push(
                    new QualityMenuItem(this.player_, {
                        level: levels[index],
                        selectable: true,
                        multiSelectable: false,
                    })
                );
            }
            return items;
        }

        buildCSSClass() {
            return `vjs-quality-selector-button vjs-control ${super.buildCSSClass()}`;
        }
    }

    videojsInstance.registerComponent('customQualitySelectorButton', QualitySelectorButton);
}
